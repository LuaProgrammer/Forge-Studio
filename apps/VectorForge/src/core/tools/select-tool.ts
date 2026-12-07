import { held, modCombo } from '../bindings';
import { about, apply, DEG, invert, movePivot, multiply, normAngle, rotate, scale, translate, type Mat, type Rect, type Transform, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { metaballOf, selectionBounds, worldBounds } from '../geometry/compute';
import { applyScaleRules, normalizeScale, topLevelSelection, translateWorld } from '../commands';
import { applyWorld } from './edit-tools';
import { offsetHandle } from '../extensions';
import { COLORS, doubleArrow, fmt, label, resizeCursor, rotateCursor, rotateHandle, rotationCenter, skewHandle, offsetDiamond } from './draw';
import { cornerDoubleClick, cornerDragTo, cornerPress, cornerRelease, cornerSel, cornerTargets, cornerWidgets, drawCornerArc, drawWidgets, hitWidget, cycleCornerStyle, type CornerDrag, type Widget } from './corner-widgets';
import { dragBracket, drawBrackets, hitBracket, type Bracket } from './textpath-brackets';

/** `b`: the box the handles sit on (visual or geometric, Preferences); `g`: the geometric box (for scaling right). */
interface Frame { m: Mat; b: Rect; g: Rect; single: string | null; pivot: Vec }

type Drag =
  | { kind: 'move'; start: Vec; r0: Rect; t0: Map<string, Transform>; moved: boolean; clickSelect: string | null; toggle?: boolean; /** The deep-select key was down: a click without a drag steps to what is underneath. */ under?: { at: Vec; deep: boolean } }
  | { kind: 'skew'; frame: Frame; u: number; v: number; q0: Vec; M: Mat; ids: string[] }
  | { kind: 'offset'; id: string; d0: number; y0: number }
  | { kind: 'scale'; frame: Frame; u: number; v: number; w0: Map<string, Mat>; t0: Map<string, Transform>; baked?: boolean }
  | { kind: 'rotate'; frame: Frame; a0: number; w0: Map<string, Mat>; t0: Map<string, Transform> }
  | { kind: 'pivot'; frame: Frame; t0: Map<string, Transform> }
  | { kind: 'marquee'; start: Vec; base: string[]; moved?: boolean }
  | { kind: 'touch'; pts: Vec[]; base: string[]; start: Vec; deep: boolean; below: boolean }
  | ({ kind: 'corner' } & CornerDrag)
  | { kind: 'bracket'; b: Bracket };

const HANDLES: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];

/**
 * Selection tool, all-in-one like Inkscape's: drag to move, corner/side handles scale. Click a selected object again
 * to switch to rotate/skew handles (corners rotate, sides skew, drag ◎ to move the center); click again to go back.
 * In both modes, hovering just outside a corner rotates (Illustrator).
 */
export class SelectTool implements Tool {
  id = 'select' as const;
  cursor = 'default';
  get hint() {
    const k = (id: string) => modCombo(id) || '(no key)';
    return `Click: select · click a selected object: rotate/skew handles · click empty space: deselect · ${k('sel.add')}: add · ${k('sel.deep')}+click: inside group · ${k('sel.below')}+click again: underneath · ${k('drag.constrain')}: 15° steps, proportions, one axis · Drag ◎: pivot`;
  }
  private drag: Drag | null = null;
  /** Inkscape's handle mode: scale handles, or rotate (corners) and skew (sides) handles. */
  mode: 'scale' | 'rotate' = 'scale';
  private selKey = '';

  constructor(private ed: Editor) {
    ed.store.on('selection', () => { const k = ed.store.selection.join(','); if (k !== this.selKey) { this.selKey = k; this.mode = 'scale'; cornerSel.clear(); } });
  }

  busy() { return !!this.drag; }

  frame(): Frame | null {
    const s = this.ed.store;
    const ids = topLevelSelection(s);
    if (!ids.length) return null;
    // Inkscape: the box is always upright (the visual bounding box), whatever the object's rotation.
    if (ids.length === 1) {
      const id = ids[0];
      const g = worldBounds(s, id), b = this.ed.boxOf(id) ?? g;
      if (!b || !g) return null;
      const n = s.get(id)!;
      return { m: [1, 0, 0, 1, 0, 0], b, g, single: id, pivot: apply(s.worldMatrix(id), { x: n.transform.pivotX, y: n.transform.pivotY }) };
    }
    const g = selectionBounds(s, ids), b = this.ed.boxOfAll(ids) ?? g;
    if (!b || !g) return null;
    const pivot = this.ed.selectionPivot ?? { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    return { m: [1, 0, 0, 1, 0, 0], b, g, single: null, pivot };
  }

  private framePoint(f: Frame, u: number, v: number): Vec {
    return apply(f.m, { x: f.b.x + f.b.w * u, y: f.b.y + f.b.h * v });
  }

  /** Screen position of a handle: the frame point pushed a little outward, like Inkscape's arrows. */
  private handleAt(f: Frame, u: number, v: number): Vec {
    const vp = this.ed.viewport, p = vp.toScreen(this.framePoint(f, u, v)), c = vp.toScreen(this.framePoint(f, 0.5, 0.5));
    const dx = p.x - c.x, dy = p.y - c.y, l = Math.hypot(dx, dy) || 1, off = 9 * this.ed.cues.handleSize;
    return { x: p.x + (dx / l) * off, y: p.y + (dy / l) * off };
  }

  /** What's under the cursor in gizmo terms. */
  private gizmoHit(screen: Vec): { kind: 'handle'; u: number; v: number } | { kind: 'skew'; u: number; v: number } | { kind: 'rotate' } | { kind: 'pivot' } | null {
    const f = this.frame();
    if (!f || this.ed.store.selection.some((id) => this.ed.store.isLocked(id))) return null;
    const vp = this.ed.viewport;
    // Inkscape: the rotation center only exists (and only moves) with the rotate/skew handles.
    if (this.mode === 'rotate') { const ps = vp.toScreen(f.pivot); if (Math.hypot(ps.x - screen.x, ps.y - screen.y) <= 9 * this.ed.cues.centerSize) return { kind: 'pivot' }; }
    const raw = HANDLES.map(([u, v]) => vp.toScreen(this.framePoint(f, u, v)));
    const tiny = Math.hypot(raw[0].x - raw[4].x, raw[0].y - raw[4].y) < 16;
    for (const [u, v] of HANDLES) {
      if (tiny && (u === 0.5 || v === 0.5)) continue;
      const p = this.handleAt(f, u, v);
      const hr = 8 * this.ed.cues.handleSize;
      if (Math.abs(p.x - screen.x) <= hr && Math.abs(p.y - screen.y) <= hr) {
        if (this.mode === 'scale') return { kind: 'handle', u, v };
        return u === 0.5 || v === 0.5 ? { kind: 'skew', u, v } : { kind: 'rotate' };
      }
    }
    if (this.mode === 'rotate') {
      // Skew from anywhere along a side (not too close to the corners).
      const sides: [number, number, number, number, number, number][] = [[0, 0, 1, 0, 0.5, 0], [1, 0, 1, 1, 1, 0.5], [0, 1, 1, 1, 0.5, 1], [0, 0, 0, 1, 0, 0.5]];
      for (const [u0, v0, u1, v1, hu, hv] of sides) {
        const a = vp.toScreen(this.framePoint(f, u0, v0)), b = vp.toScreen(this.framePoint(f, u1, v1));
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 30) continue;
        const t = ((screen.x - a.x) * (b.x - a.x) + (screen.y - a.y) * (b.y - a.y)) / (len * len);
        const dist = Math.abs((screen.x - a.x) * (b.y - a.y) - (screen.y - a.y) * (b.x - a.x)) / len;
        if (t > 12 / len && t < 1 - 12 / len && dist <= 5) return { kind: 'skew', u: hu, v: hv };
      }
    }
    // Illustrator's rotation: just outside a corner, past the handle.
    for (const [u, v] of HANDLES) {
      if (u === 0.5 || v === 0.5) continue;
      const c = vp.toScreen(this.framePoint(f, u, v));
      const d = Math.hypot(c.x - screen.x, c.y - screen.y);
      if (d > 17 && d <= 32 && !this.insideFrame(f, vp.toWorld(screen))) return { kind: 'rotate' };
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

  /** Screen position of the offset handle when one dynamic/linked offset is selected. */
  private offsetHandleScreen(): { id: string; p: Vec } | null {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (ids.length !== 1 || s.get(ids[0])?.type !== 'offset') return null;
    const w = offsetHandle(s, ids[0]);
    return w ? { id: ids[0], p: this.ed.viewport.toScreen(w) } : null;
  }

  /** Live-corner widgets for a single selected rectangle or star (Illustrator shows them on live shapes). */
  widgets(): Widget[] {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (ids.length !== 1 || this.mode === 'rotate') return [];
    const t = s.get(ids[0])?.type;
    return t === 'rect' || t === 'star' ? cornerWidgets(this.ed, ids) : [];
  }

  /** World matrix of the first selected object when the gesture started (to remember the transform). */
  private ref: { id: string; w0: Mat } | null = null;

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const first = topLevelSelection(s)[0];
    this.ref = first ? { id: first, w0: s.worldMatrix(first) } : null;
    if (e.button !== 0) return;
    const ids = topLevelSelection(s);
    // Dynamic / linked offset: the diamond on top of the outline drags the distance (Inkscape).
    const oh = this.offsetHandleScreen();
    if (oh && Math.hypot(oh.p.x - e.screen.x, oh.p.y - e.screen.y) <= 8) {
      this.drag = { kind: 'offset', id: oh.id, d0: (s.get(oh.id) as unknown as { distance: number }).distance, y0: apply(invert(s.worldMatrix(oh.id)), e.world).y };
      return;
    }
    // Text on a path: its start and end brackets.
    const br = hitBracket(ed, e.screen);
    if (br) { this.drag = { kind: 'bracket', b: br }; return; }
    const cw = hitWidget(ed, this.widgets(), e.screen);
    if (cw) {
      const all = this.widgets();
      if (held('corner.cycle', e)) { cycleCornerStyle(ed, cornerTargets(all, cw, false)); return; }
      if (e.clicks >= 2) { ed.hooks.cornerOptions?.(cornerDoubleClick(cw, all, cornerTargets(all, cw, false))); ed.requestRender(); return; }
      const cd = cornerPress(cw, all, held('sel.add', e));
      if (cd) this.drag = { kind: 'corner', ...cd };
      ed.requestRender();
      return;
    }
    const add = held('sel.add', e), deep = held('sel.deep', e), below = held('sel.below', e), touch = held('sel.touch', e);
    const g = this.gizmoHit(e.screen);
    const f = this.frame();
    const plain = ed.hit(e.world, false);
    const inner = deep ? ed.hit(e.world, true) : null;
    // The deep key on something inside a group: that item is picked (a click on it again steps to what is underneath),
    // and a drag moves it. A drag of an already selected group still moves the group.
    if (!g && inner && inner !== plain) {
      const was = s.selection.includes(inner);
      const holding = !!plain && s.selection.includes(plain);
      let clickSelect: string | null = null;
      if (!holding && !was) s.setSelection(add ? [...s.selection, inner] : [inner]);
      else if (add && was) clickSelect = inner;
      const moving = topLevelSelection(s);
      ed.snapper.prepare(moving, ed.viewport.visibleWorld());
      this.drag = { kind: 'move', start: e.world, r0: ed.boxOfAll(moving) ?? { x: e.world.x, y: e.world.y, w: 0, h: 0 }, t0: this.snapshot(moving).t0, moved: false, clickSelect: holding ? inner : clickSelect,
        under: holding || (was && below) ? { at: e.world, deep: true } : undefined };
      // Holding the group: a click selects the item itself.
      if (holding && this.drag.kind === 'move') this.drag.under = undefined;
      return;
    }
    // Otherwise a drag draws a touch-selection line (everything it crosses is selected; no box) and a click (no drag)
    // selects the object below the one already selected at this point.
    if (touch || below) {
      this.drag = { kind: 'touch', pts: [e.world], base: add ? [...s.selection] : [], start: e.screen, deep, below };
      return;
    }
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
    const hit = plain;
    if (hit) {
      let clickSelect: string | null = null;
      // Inkscape: clicking an object that is already selected (alone or with others) switches between the scale and
      // the rotate / skew handles and keeps the whole selection.
      const toggle = !add && s.selection.includes(hit);
      if (add) {
        if (s.selection.includes(hit)) clickSelect = hit; // toggle off on click (if no drag)
        else s.setSelection([...s.selection, hit]);
      } else if (!s.selection.includes(hit)) s.setSelection([hit]);
      const moving = topLevelSelection(s);
      ed.snapper.prepare(moving, ed.viewport.visibleWorld());
      this.drag = { kind: 'move', start: e.world, r0: ed.boxOfAll(moving) ?? { x: e.world.x, y: e.world.y, w: 0, h: 0 }, t0: this.snapshot(moving).t0, moved: false, clickSelect, toggle };
      return;
    }
    // Like Inkscape, an object is grabbed only on what is drawn (its fill or near its stroke), never on the empty inside
    // of its box: a press there starts a rubber band.
    // Empty space: a drag is a rubber band (it replaces the selection, Shift adds to it); a single click (no drag)
    // lets go of the selection, like Inkscape.
    this.drag = { kind: 'marquee', start: e.world, base: add ? [...s.selection] : [] };
  }

  /** Select the next object down under a point (from the topmost again after the last). */
  private selectBelow(at: Vec, deep: boolean) {
    const s = this.ed.store, stack = this.stackAt(at, deep);
    if (!stack.length) return;
    const cur = s.selection.length === 1 ? stack.indexOf(s.selection[0]) : -1;
    s.setSelection([stack[(cur + 1) % stack.length]]);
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
      if (hitWidget(ed, this.widgets(), e.screen) || hitBracket(ed, e.screen)) { ed.setCursor('pointer'); return; }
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
      const hov = h ? ed.selectable(h, held('sel.deep', e)) : null;
      if (hov !== ed.hoverId) { ed.hoverId = hov; ed.requestRender(); }
      return;
    }
    const d = this.drag;
    switch (d.kind) {
      case 'bracket': dragBracket(ed, d.b, e.world); break;
      case 'corner': {
        cornerDragTo(ed, d, e.world, ed.snapper.pixelOn && !e.free);
        ed.status(d.relative ? `${d.targets.length} corners ${d.r - d.w.r >= 0 ? '+' : '−'}${fmt(Math.abs(d.r - d.w.r))}` : `Corner radius ${fmt(d.r)}`);
        break;
      }
      case 'move': {
        let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) * ed.viewport.zoom < 3) return;
        d.moved = true;
        if (e.constrain) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        const snap = ed.snapper.snapRect({ ...d.r0, x: d.r0.x + dx, y: d.r0.y + dy }, ed.viewport.zoom, !!e.free);
        if (!e.constrain || dx) dx += snap.dx;
        if (!e.constrain || dy) dy += snap.dy;
        for (const [id, t] of d.t0) { s.update(id, { transform: t }, true); translateWorld(s, id, dx, dy); }
        ed.overlay.lines = snap.lines; ed.overlay.distances = snap.distances;
        s.emit('change');
        break;
      }
      case 'scale': this.doScale(d, e); break;
      case 'offset': {
        const y = apply(invert(s.worldMatrix(d.id)), e.world).y;
        let dist = d.d0 + (d.y0 - y);
        if (ed.snapper.pixelOn && !e.free) dist = Math.round(dist * 2) / 2;
        s.update(d.id, { distance: dist } as never);
        ed.status(`Offset ${fmt(dist)} px`);
        break;
      }
      case 'skew': {
        const f = d.frame, q = apply(invert(f.m), e.world);
        const horiz = d.u === 0.5;
        // The dragged side only, or both sides around the middle (Preferences › Keyboard › Skew, and its key held);
        // the constrain key: 15° steps.
        const anchor = e.skewBoth ? (horiz ? f.b.y + f.b.h / 2 : f.b.x + f.b.w / 2) : horiz ? f.b.y + f.b.h * (1 - d.v) : f.b.x + f.b.w * (1 - d.u);
        const arm = horiz ? f.b.y + f.b.h * d.v - anchor : f.b.x + f.b.w * d.u - anchor;
        let k = Math.abs(arm) > 1e-9 ? (horiz ? q.x - d.q0.x : q.y - d.q0.y) / arm : 0;
        if (e.constrain) k = Math.tan(Math.round(Math.atan(k) / (15 * DEG)) * 15 * DEG);
        const L: Mat = horiz ? [1, 0, k, 1, -k * anchor, 0] : [1, k, 0, 1, 0, -k * anchor];
        d.M = multiply(f.m, multiply(L, invert(f.m)));
        // Live, like Inkscape: re-apply the skew to the original objects on every move.
        s.revert();
        applyWorld(ed, d.ids, d.M, false);
        s.setSelection(d.ids.filter((id) => s.get(id)));
        ed.status(`Skew ${horiz ? 'horizontal' : 'vertical'} ${fmt(Math.atan(k) / DEG)}°`);
        break;
      }
      case 'rotate': {
        const f = d.frame;
        let delta = (Math.atan2(e.world.y - f.pivot.y, e.world.x - f.pivot.x) - d.a0) / DEG;
        if (f.single) {
          const t = d.t0.get(f.single)!;
          let rot = t.rotation + delta;
          if (e.constrain) rot = Math.round(rot / 15) * 15;
          s.update(f.single, { transform: { ...t, rotation: normAngle(rot) } });
          ed.status(`Rotation ${fmt(normAngle(rot))}°`);
        } else {
          if (e.constrain) delta = Math.round(delta / 15) * 15;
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
        // The rotation center snaps to the box's points and the objects' own nodes, glides along their outlines and
        // the box's edges, then to everything else (Snapping › Rotation center; Alt: free).
        const box = [this.framePoint(f, 0, 0), this.framePoint(f, 1, 0), this.framePoint(f, 1, 1), this.framePoint(f, 0, 1)];
        const sp = ed.snapper.snapPivot(e.world, box, pts, f.single ? [f.single] : topLevelSelection(s), ed.viewport.zoom, !!e.free);
        const p = sp.p;
        ed.status(sp.text ? `${sp.text} · Alt: free` : 'Rotation center · Alt: free');
        if (f.single) {
          const q = apply(invert(s.worldMatrix(f.single)), p);
          s.update(f.single, { transform: movePivot(s.get(f.single)!.transform, q.x, q.y) });
        } else { ed.selectionPivot = p; ed.requestRender(); }
        break;
      }
      case 'touch': {
        const last = d.pts[d.pts.length - 1];
        const steps = Math.max(1, Math.ceil((Math.hypot(e.world.x - last.x, e.world.y - last.y) * ed.viewport.zoom) / 3));
        const hits = new Set(s.selection.filter((id) => !d.base.includes(id)));
        for (let i = 1; i <= steps; i++) {
          const p = { x: last.x + ((e.world.x - last.x) * i) / steps, y: last.y + ((e.world.y - last.y) * i) / steps };
          const h = ed.hit(p);
          if (h) hits.add(h);
        }
        d.pts.push(e.world);
        ed.overlay.touch = d.pts;
        s.setSelection([...new Set([...d.base, ...hits])]);
        break;
      }
      case 'marquee': {
        if (!d.moved && Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * ed.viewport.zoom < 3) break;
        d.moved = true;
        const r = rectFrom(d.start, e.world);
        ed.overlay.marquee = r;
        // Inkscape: only objects completely inside the box.
        const inside = ed.selectableNodes().filter((id) => {
          const b = ed.boxOfAll([id]);
          return b && b.x >= r.x && b.x + b.w <= r.x + r.w && b.y >= r.y && b.y + b.h <= r.y + r.h;
        });
        s.setSelection([...new Set([...d.base, ...inside])]);
        break;
      }
    }
  }

  private doScale(d: Extract<Drag, { kind: 'scale' }>, e: PointerInfo) {
    const ed = this.ed, s = ed.store, f = d.frame;
    const fromCenter = !!e.alt2;
    const au = fromCenter ? 0.5 : 1 - d.u, av = fromCenter ? 0.5 : 1 - d.v;
    const A = { x: f.b.x + f.b.w * au, y: f.b.y + f.b.h * av };
    const H = { x: f.b.x + f.b.w * d.u, y: f.b.y + f.b.h * d.v };
    // Snap the dragged handle in world space when the frame is axis-aligned.
    let pw = e.world;
    const axisAligned = Math.abs(f.m[1]) < 1e-9 && Math.abs(f.m[2]) < 1e-9;
    if (axisAligned) { const sp = ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free); pw = sp.p; ed.overlay.lines = sp.lines; }
    const q = apply(invert(f.m), pw);
    let fx = d.u === 0.5 ? 1 : (q.x - A.x) / (H.x - A.x || 1e-9);
    let fy = d.v === 0.5 ? 1 : (q.y - A.y) / (H.y - A.y || 1e-9);
    if (e.constrain) {
      if (d.u === 0.5) fx = Math.abs(fy) * Math.sign(fx || 1);
      else if (d.v === 0.5) fy = Math.abs(fx) * Math.sign(fy || 1);
      else { const m = Math.max(Math.abs(fx), Math.abs(fy)); fx = m * Math.sign(fx || 1); fy = m * Math.sign(fy || 1); }
    }
    const clamp = (v: number) => (Math.abs(v) < 1e-4 ? 1e-4 * (Math.sign(v) || 1) : v);
    fx = clamp(fx); fy = clamp(fy);
    const vis = { w: Math.abs(f.b.w * fx), h: Math.abs(f.b.h * fy) };
    let S = multiply(translate(A.x, A.y), multiply(scale(fx, fy), translate(-A.x, -A.y)));
    // A visual box (stroke included): the stroke doesn't stretch with the box, so the outline is scaled so that what's
    // painted fills the new box (Inkscape does the same). With stroke scaling on, the stroke's share grows with it.
    const G = f.g;
    if (G.x - f.b.x > 1e-9 || G.y - f.b.y > 1e-9 || f.b.x + f.b.w - G.x - G.w > 1e-9 || f.b.y + f.b.h - G.y - G.h > 1e-9) {
      const axis = (v0: number, vw: number, g0: number, gw: number, a: number, k: number, ps: number) => {
        if (k === 1) return { k: 1, o: 0 };
        const t0 = a + (v0 - a) * k, t1 = a + (v0 + vw - a) * k, lo = Math.min(t0, t1), hi = Math.max(t0, t1);
        const padLo = g0 - v0, padHi = v0 + vw - g0 - gw, pl = (k > 0 ? padLo : padHi) * ps, ph = (k > 0 ? padHi : padLo) * ps;
        if (gw < 1e-9) return { k, o: (lo + pl + hi - ph) / 2 - g0 * k };
        const gk = (Math.sign(k) * Math.max(1e-4 * gw, hi - ph - (lo + pl))) / gw;
        return { k: gk, o: (k > 0 ? lo + pl : hi - ph) - g0 * gk };
      };
      let ps = 1, X = { k: fx, o: 0 }, Y = { k: fy, o: 0 };
      for (let it = 0; it < (ed.options.scaleStroke ? 4 : 1); it++) {
        X = axis(f.b.x, f.b.w, G.x, G.w, A.x, fx, ps); Y = axis(f.b.y, f.b.h, G.y, G.h, A.y, fy, ps);
        if (ed.options.scaleStroke) ps = Math.sqrt(Math.abs(X.k * Y.k));
      }
      S = [X.k, 0, 0, Y.k, X.o, Y.o];
      fx = X.k; fy = Y.k;
    }
    // Scaling a turned object unevenly along the page axes skews it: like Inkscape, apply it for real (as a path).
    const uneven = Math.abs(Math.abs(fx) - Math.abs(fy)) > 1e-6;
    const turned = [...d.w0.values()].some((w) => Math.abs(w[1]) > 1e-9 || Math.abs(w[2]) > 1e-9);
    if (uneven && turned) {
      s.revert();
      applyWorld(ed, [...d.w0.keys()], S, false);
      s.setSelection([...d.w0.keys()].filter((id) => s.get(id)));
      d.baked = true;
      applyScaleRules(s, [...d.w0.keys()], Math.sqrt(Math.abs(fx * fy)), { stroke: ed.options.scaleStroke, corners: ed.options.scaleCorners }, true);
    } else {
      // From the state the drag started in, every move: rectangles, ellipses and pictures take the new size as their
      // width and height right away (as they will when let go), so their stroke keeps its width while dragging too.
      s.revert(); d.baked = false;
      for (const [id, w] of d.w0) { s.update(id, { transform: d.t0.get(id)! }, true); s.setWorldMatrix(id, multiply(S, w)); normalizeScale(s, id); }
      // Stroke widths and rounded corners follow the Commands bar's two toggles (Inkscape's).
      applyScaleRules(s, [...d.w0.keys()], Math.sqrt(Math.abs(fx * fy)), { stroke: ed.options.scaleStroke, corners: ed.options.scaleCorners });
    }
    s.emit('change');
    ed.status(`${fmt(vis.w)} × ${fmt(vis.h)}`);
  }

  up(_e: PointerInfo) {
    const ed = this.ed, s = ed.store, d = this.drag;
    this.drag = null;
    if (d?.kind === 'skew') ed.lastTransform = d.M;
    else if (d && (d.kind === 'move' || d.kind === 'scale' || d.kind === 'rotate')) {
      const id = d.kind === 'move' ? [...d.t0.keys()][0] : this.ref?.id;
      const w0 = d.kind === 'move' ? null : this.ref?.w0;
      queueMicrotask(() => {
        if (!id || !s.get(id)) return;
        if (d.kind === 'move') { if (d.moved) { const b = ed.boxOfAll([...d.t0.keys()]); if (b) ed.lastTransform = [1, 0, 0, 1, b.x - d.r0.x, b.y - d.r0.y]; } }
        else if (w0) ed.lastTransform = multiply(s.worldMatrix(id), invert(w0));
      });
    }
    ed.overlay = { lines: [], distances: [], marquee: null };
    if (!d) return;
    switch (d.kind) {
      case 'offset': s.commit('Offset'); break;
      case 'skew':
        if (Math.abs(d.M[2]) > 1e-9 || Math.abs(d.M[1]) > 1e-9 || Math.abs(d.M[0] - 1) > 1e-9) {
          for (const id of d.ids) if (s.get(id)) normalizeScale(s, id);
          s.setSelection(d.ids.filter((id) => s.get(id)));
          s.commit('Skew');
        }
        break;
      case 'move':
        if (d.moved) s.commit('Move');
        else if (d.under) this.selectBelow(d.under.at, d.under.deep);
        else if (d.toggle && !d.clickSelect) { this.mode = this.mode === 'scale' ? 'rotate' : 'scale'; ed.status(this.mode === 'rotate' ? 'Rotate & skew: drag corner arrows to rotate, side arrows to skew, ◎ to move the center · click again for scale handles' : 'Scale handles'); }
        else if (d.clickSelect) {
          // A click on an item of the held group picks just it; with the add key it comes off the selection.
          if (!held('sel.add', _e) && !s.selection.includes(d.clickSelect)) s.setSelection([d.clickSelect]);
          else if (s.selection.length > 1 && !held('sel.add', _e)) s.setSelection([d.clickSelect]);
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
      case 'marquee':
        if (!d.moved && !held('sel.add', _e) && s.selection.length) { this.mode = 'scale'; s.setSelection([]); }
        break;
      case 'touch': {
        ed.overlay.touch = null;
        if (d.pts.length < 3 && Math.hypot(_e.screen.x - d.start.x, _e.screen.y - d.start.y) < 4) {
          // A plain click: the object below the selected one here.
          if (d.below || d.deep) this.selectBelow(d.pts[0], d.deep);
        }
        ed.requestRender();
        break;
      }
      case 'bracket': s.commit('Text brackets'); break;
      case 'corner': cornerRelease(d); if (d.moved) s.commit('Round corners'); break;
    }
    ed.requestRender();
  }

  dblclick(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    // Corner widgets handle their own double-click (with the app's double-click speed).
    if (hitWidget(ed, this.widgets(), e.screen)) return;
    const leaf = ed.hitLeaf(e.world);
    if (!leaf) {
      if (s.scope) { const prev = s.scope; s.scope = s.get(prev)?.parent ?? null; if (s.scope && s.get(s.scope)?.type === 'layer') s.scope = null; s.setSelection([prev]); return; }
      // Double-click on empty space: let go of the selection (scale or rotate handles alike).
      if (!held('sel.add', e) && s.selection.length) { this.mode = 'scale'; s.setSelection([]); }
      return;
    }
    const cur = ed.selectable(leaf);
    const n = s.get(cur)!;
    if (n.type === 'group' || n.type === 'boolean' || n.type === 'radial') {
      s.scope = cur;
      // A metaball group is picked as one shape until entered: pick again inside it, the shape under the pointer.
      const inner = metaballOf(n) ? ed.hitLeaf(e.world) : leaf;
      s.setSelection(inner && inner !== cur ? [ed.selectable(inner)] : []);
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
      if (cornerSel.size) { cornerSel.clear(); this.ed.requestRender(); return true; }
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
    // The frame is dashed (Inkscape); with several objects each also has its own dashed box (drawn by the canvas).
    ctx.lineWidth = k;
    const frame = () => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke(); };
    void frame; // the dashed boxes come from the canvas (Preferences › Editing › Selected objects show)
    const tiny = Math.hypot(pts[0].x - pts[2].x, pts[0].y - pts[2].y) < 16 * k;
    const locked = ed.store.selection.some((id) => ed.store.isLocked(id));
    if (!locked && !this.drag) {
      const c = D(this.framePoint(f, 0.5, 0.5));
      for (const [u, v] of HANDLES) {
        const side = u === 0.5 || v === 0.5;
        if (tiny && side) continue;
        const hp = this.handleAt(f, u, v), p = { x: hp.x * k, y: hp.y * k };
        const a = D(this.framePoint(f, u === 0.5 ? 0 : u, v === 0.5 ? 0 : v)), b = D(this.framePoint(f, u === 0.5 ? 1 : u, v === 0.5 ? 1 : v));
        const along = Math.atan2(b.y - a.y, b.x - a.x), out = Math.atan2(p.y - c.y, p.x - c.x);
        const hk = k * ed.cues.handleSize;
        if (this.mode === 'scale') doubleArrow(ctx, p, side ? along + Math.PI / 2 : out, hk);
        else if (side) skewHandle(ctx, p, along, hk);
        else rotateHandle(ctx, p, out, hk);
      }
    }
    if (this.mode === 'rotate' || this.drag?.kind === 'pivot') rotationCenter(ctx, D(f.pivot), k * ed.cues.centerSize);
    const oh = this.offsetHandleScreen();
    if (oh) offsetDiamond(ctx, { x: oh.p.x * k, y: oh.p.y * k }, k);
    const d = this.drag;
    drawWidgets(ed, ctx, this.widgets(), d?.kind === 'corner' && d.moved ? d.w : null);
    drawBrackets(ed, ctx, d?.kind === 'bracket' ? d.b.which : undefined);
    if (d?.kind === 'corner') drawCornerArc(ed, ctx, d.w, d.r);
    // Size label below the frame.
    const bottom = pts.reduce((a, b) => (b.y > a.y ? b : a));
    const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
    // The size as the W / H boxes show it (the object's own, without its stroke).
    const sb = selectionBounds(ed.store, topLevelSelection(ed.store));
    if (sb && !this.drag) {
      const n = f.single ? ed.store.get(f.single) : null;
      const w = n ? Math.abs(f.g.w * n.transform.scaleX) : sb.w, h = n ? Math.abs(f.g.h * n.transform.scaleY) : sb.h;
      label(ctx, `${fmt(w)} × ${fmt(h)}`, { x: cx, y: bottom.y + 26 * k }, k, COLORS.accent);
    }
  }
}

export function rectFrom(a: Vec, b: Vec): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
