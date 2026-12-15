// The Perspective Grid tool (Illustrator's, Shift+P) and what the grid does while it is shown, whatever the tool:
// it is drawn over the art; rectangles, ellipses, polygons, stars, lines and text drawn while a plane is active land on
// that plane; objects on planes follow their plane when moved or resized, and when the grid changes.
//
// The tool: every handle says what it does when the pointer is over it (status bar and a label by the handle):
// vanishing points slide along the horizon, the horizon moves up and down, the ground point moves the whole grid,
// the three extent handles set how far the walls and the floor reach. 1, 2, 3, 4 pick the left wall, the floor,
// the right wall, or no plane. Clicking an object puts it on the active plane.
import type { Editor, PointerInfo, Tool } from '../editor';
import type { PersPlane, PerspGrid } from '@forge/drawing/model/types';
import type { Vec } from '@forge/drawing/math/matrix';
import {
  attachToPlane, attached, camera, defaultGrid, followPlanes, gridLines, PLANE_COLORS, planeAxes, planeName, planeOutline, planePoint, PLANES, setGrid, project,
} from '../perspgrid';
import { DRAWING_TOOLS } from '../editor';

type Handle = 'vl' | 'vr' | 'vv' | 'cv' | 'horizon' | 'origin' | 'extL' | 'extR' | 'extH' | 'focal';
const LABELS: Record<Handle, string> = {
  vl: 'Left vanishing point: drag sideways', vr: 'Right vanishing point: drag sideways', vv: 'Vertical vanishing point: drag it (closer = steeper)',
  cv: 'Center of vision: drag between the vanishing points to turn the walls', horizon: 'Horizon (eye level): drag up or down', origin: 'Ground point: drag to move the whole grid',
  extL: 'How far the left wall and floor reach: drag along the line', extR: 'How far the right wall and floor reach: drag along the line', extH: 'How tall the walls are: drag up or down',
  focal: 'Depth: drag sideways (closer to the vanishing point = deeper)',
};
const LABELS_1: Partial<Record<Handle, string>> = { vl: 'Vanishing point: drag it anywhere', extL: 'How wide the front wall and floor are: drag along the line', extR: 'How deep the side wall and floor reach: drag along the line' };
/** Tools that draw on the active plane. */
const ON_PLANE = new Set(['rect', 'roundrect', 'ellipse', 'polygon', 'star', 'shapes', 'line', 'text', 'arc', 'spiral']);

/** Show the grid (making one for the page the first time); hide it again. */
export function toggleGrid(ed: Editor, show?: boolean) {
  const s = ed.store, g = s.doc.perspective;
  const on = show ?? !g?.show;
  if (!g) s.doc.perspective = defaultGrid({ x: 0, y: 0, w: s.doc.width, h: s.doc.height });
  else s.doc.perspective = { ...g, show: on };
  s.emit('change'); s.emit('structure');
  s.commit(on ? 'Show perspective grid' : 'Hide perspective grid');
  ed.requestRender();
  ed.hooks.toolOptionsChanged?.();
}
/** Start the grid over as a 1-, 2- or 3-point grid on the page (objects on it follow). */
export function presetGrid(ed: Editor, mode: 1 | 2 | 3) {
  const s = ed.store, old = s.doc.perspective;
  const g = defaultGrid({ x: 0, y: 0, w: s.doc.width, h: s.doc.height }, mode);
  s.doc.perspective = { ...g, active: old?.active === undefined ? g.active : old.active, cell: old?.cell ?? g.cell };
  setGrid(s, {});
  s.commit(`${mode}-point perspective`);
  ed.requestRender(); ed.hooks.toolOptionsChanged?.();
}
export function setActivePlane(ed: Editor, p: PersPlane | null) {
  const g = ed.store.doc.perspective;
  if (!g) return;
  ed.store.doc.perspective = { ...g, active: p };
  ed.store.emit('change');
  ed.status(p ? `Drawing on the ${planeName(g, p).toLowerCase()}` : 'Drawing flat (no plane)');
  ed.requestRender(); ed.hooks.toolOptionsChanged?.();
}

/** Wire the grid into the editor: its drawing, drawing on planes, objects following their planes. */
export function installPerspectiveGrid(ed: Editor) {
  const s = ed.store;
  s.beforeCommit.push((_label, isNew) => {
    const g = s.doc.perspective;
    if (!g) return;
    // New shapes from the drawing tools go onto the active plane.
    if (g.show && g.active && ON_PLANE.has(ed.tool?.id ?? '')) {
      const fresh = Object.values(s.doc.nodes).filter((n) => isNew(n.id) && !n.persp && n.type !== 'layer' && n.type !== 'clone' && !n.generated && (!n.parent || s.get(n.parent)?.type === 'layer')).map((n) => n.id);
      if (fresh.length && attachToPlane(s, fresh, g.active) < fresh.length) ed.status('Part of that is off the plane (above the horizon?): it was left flat');
    }
    followPlanes(s);
  });
  // While dragging (moving, resizing), objects on planes follow live.
  let queued = false;
  s.on('change', () => {
    if (queued || !s.doc.perspective) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (attached(s).length && followPlanes(s)) ed.requestRender(); });
  });
  ed.overlays.add((ctx) => drawGrid(ctx, ed));
  void DRAWING_TOOLS;
}

/** The grid over the art: the planes' lines in their colors (the active plane stronger), the horizon. */
function drawGrid(ctx: CanvasRenderingContext2D, ed: Editor) {
  const g = ed.store.doc.perspective;
  if (!g?.show) return;
  const vp = ed.viewport, k = ed.dpr, S = (p: Vec) => { const q = vp.toScreen(p); return [q.x * k, q.y * k] as const; };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const c = camera(g);
  ctx.lineWidth = k;
  // Horizon.
  ctx.strokeStyle = 'rgba(255, 79, 94, .8)'; ctx.setLineDash([]);
  const w = ctx.canvas.width;
  const hy = vp.toScreen({ x: 0, y: g.horizon }).y * k;
  if (g.mode !== 3) { ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(w, hy); ctx.stroke(); }
  else { const a = S({ x: g.vl, y: g.horizon }), b = S({ x: g.vr, y: g.horizon }); const dx = b[0] - a[0], dy = b[1] - a[1], L = 1e5; ctx.beginPath(); ctx.moveTo(a[0] - dx * L, a[1] - dy * L); ctx.lineTo(b[0] + dx * L, b[1] + dy * L); ctx.stroke(); }
  if (!c) { ctx.fillStyle = '#ff4f5e'; ctx.font = `600 ${11 * k}px system-ui, sans-serif`; ctx.fillText('These vanishing points can’t make a grid: move them apart', 12 * k, hy - 8 * k); return; }
  for (const p of PLANES) {
    const act = g.active === p, col = PLANE_COLORS[p];
    const out = planeOutline(g, p);
    if (out && act) { ctx.fillStyle = col; ctx.globalAlpha = 0.07; ctx.beginPath(); out.forEach((q, i) => { const [x, y] = S(q); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); }
    ctx.globalAlpha = act ? 0.75 : 0.32; ctx.strokeStyle = col;
    ctx.beginPath();
    for (const [a, b] of gridLines(g, p)) { const A = S(a), B = S(b); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  void project;
}

export class PerspectiveGridTool implements Tool {
  id = 'perspgrid' as const;
  cursor = 'default';
  hint = 'Drag the grid’s handles (each says what it does) · 1 left wall, 2 floor, 3 right wall, 4 no plane · click an object to put it on the active plane · Shift+click: take it off';
  private hot: Handle | null = null;
  private drag: { h: Handle; g0: PerspGrid; start: Vec } | null = null;
  constructor(private ed: Editor) {}

  activate() { const s = this.ed.store; if (!s.doc.perspective?.show) toggleGrid(this.ed, true); this.ed.requestRender(); }
  deactivate() { this.hot = null; this.drag = null; }
  busy() { return !!this.drag; }

  /** The handles' places on the canvas. */
  private handles(): [Handle, Vec][] {
    const g = this.ed.store.doc.perspective, c = g && camera(g);
    if (!g || !c) return g ? [['vl', { x: g.vl, y: g.horizon }], ['vr', { x: g.vr, y: g.horizon }]] : [];
    const out: [Handle, Vec][] = [['origin', g.origin]];
    const ax = (p: PersPlane, a: number, b: number) => planePoint(c, g, p, a, b);
    const eL = ax('F', g.ext.L, 0), eR = ax('F', 0, g.ext.R), eH = ax('L', 0, g.ext.H);
    if (eL) out.push(['extL', eL]); if (eR) out.push(['extR', eR]); if (eH) out.push(['extH', eH]);
    out.push(['vl', { x: g.vl, y: g.horizon }]);
    if (g.mode !== 1) out.push(['vr', { x: g.vr, y: g.horizon }]);
    if (g.mode === 2) out.push(['cv', { x: c.cx, y: g.horizon }]);
    if (g.mode === 3 && g.vv) out.push(['vv', g.vv]);
    if (g.mode === 1) out.push(['focal', { x: g.vl + (g.focal ?? 800) * 0.35, y: g.horizon }]);
    // The horizon handle: on the horizon, to the left of the view.
    const vw = this.ed.viewport.visibleWorld();
    if (g.mode !== 3) out.push(['horizon', { x: vw.x + 40 / this.ed.viewport.zoom, y: g.horizon }]);
    return out;
  }
  private hit(screen: Vec): Handle | null {
    const vp = this.ed.viewport;
    for (const [h, p] of this.handles().reverse()) { const q = vp.toScreen(p); if (Math.hypot(q.x - screen.x, q.y - screen.y) <= 9) return h; }
    return null;
  }

  down(e: PointerInfo) {
    const s = this.ed.store, g = s.doc.perspective;
    if (!g) return;
    const h = g.locked ? null : this.hit(e.screen);
    if (h) { this.drag = { h, g0: { ...g, ext: { ...g.ext } }, start: e.world }; return; }
    // Click an object: on the active plane (Shift: off its plane).
    const id = this.ed.hit(e.world, true);
    if (!id) return;
    const top = id;
    if (e.shift) { void import('../perspgrid').then((m) => { if (m.releaseFromPlane(s, [top]) ) { s.commit('Release from perspective'); this.ed.requestRender(); } }); return; }
    if (!g.active) { this.ed.status('Pick a plane first (1 left wall, 2 floor, 3 right wall), then click the object'); return; }
    if (s.get(top)?.persp) { this.ed.status('That object is already on a plane (Shift+click takes it off)'); return; }
    const n = attachToPlane(s, [top], g.active);
    if (n) { s.setSelection([top]); s.commit('Put on perspective plane'); this.ed.requestRender(); }
    else this.ed.status('It can’t go on that plane (pictures and clones can’t be put in perspective)');
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store;
    if (!dragging || !this.drag) {
      const h = this.hit(e.screen);
      if (h !== this.hot) { this.hot = h; this.cursor = h ? 'grab' : 'default'; ed.requestRender(); }
      if (h) ed.status(this.label(h));
      return;
    }
    const d = this.drag, g0 = d.g0, p = e.world, dx = p.x - d.start.x, dy = p.y - d.start.y;
    const c0 = camera(g0);
    const patch: Partial<PerspGrid> = {};
    switch (d.h) {
      case 'vl': if (g0.mode === 1) { patch.vl = g0.vl + dx; patch.horizon = g0.horizon + dy; } else { patch.vl = Math.min(g0.vl + dx, g0.vr - 10); if (g0.mode === 2 && g0.cv !== undefined) patch.cv = Math.max(patch.vl + 2, g0.cv); } break;
      case 'vr': patch.vr = Math.max(g0.vr + dx, g0.vl + 10); if (g0.mode === 2 && g0.cv !== undefined) patch.cv = Math.min(patch.vr - 2, g0.cv); break;
      case 'cv': patch.cv = Math.max(g0.vl + 2, Math.min(g0.vr - 2, (c0?.cx ?? g0.vl) + dx)); break;
      case 'vv': patch.vv = { x: (g0.vv?.x ?? 0) + dx, y: (g0.vv?.y ?? 0) + dy }; break;
      case 'horizon': patch.horizon = g0.horizon + dy; break;
      case 'origin': patch.origin = { x: g0.origin.x + dx, y: g0.origin.y + dy }; break;
      case 'focal': patch.focal = Math.max(20, ((g0.focal ?? 800) * 0.35 + dx) / 0.35); break;
      case 'extL': case 'extR': case 'extH': {
        if (!c0) break;
        // Along the handle's own line: the plane point nearest the pointer.
        const which = d.h, best = this.alongLine(g0, which, p);
        if (best !== null) patch.ext = { ...g0.ext, [which === 'extL' ? 'L' : which === 'extR' ? 'R' : 'H']: Math.max(g0.cell, best) };
        break;
      }
    }
    setGrid(s, patch);
    ed.status(this.label(d.h));
    ed.requestRender();
  }
  /** How far along a plane's edge line the point nearest `p` is. */
  private alongLine(g: PerspGrid, h: 'extL' | 'extR' | 'extH', p: Vec): number | null {
    const c = camera(g); if (!c) return null;
    let best: number | null = null, bd = Infinity;
    const max = Math.max(g.ext.L, g.ext.R, g.ext.H) * 4 + 2000;
    for (let i = 1; i <= 400; i++) {
      const t = (i / 400) ** 2 * max;
      const q = h === 'extL' ? planePoint(c, g, 'F', t, 0) : h === 'extR' ? planePoint(c, g, 'F', 0, t) : planePoint(c, g, 'L', 0, t);
      if (!q) break;
      const dd = Math.hypot(q.x - p.x, q.y - p.y);
      if (dd < bd) { bd = dd; best = t; }
    }
    return best;
  }
  up() {
    if (!this.drag) return;
    this.drag = null;
    this.ed.store.commit('Perspective grid');
    this.ed.hooks.toolOptionsChanged?.();
  }
  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const map: Record<string, PersPlane | null> = { '1': 'L', '2': 'F', '3': 'R', '4': null };
    if (e.key in map) { setActivePlane(this.ed, map[e.key]); return true; }
    return false;
  }
  private label(h: Handle) { const g = this.ed.store.doc.perspective; return (g?.mode === 1 ? LABELS_1[h] : undefined) ?? LABELS[h]; }

  overlay(ctx: CanvasRenderingContext2D) {
    const g = this.ed.store.doc.perspective;
    if (!g?.show) return;
    const vp = this.ed.viewport, k = this.ed.dpr;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `600 ${10 * k}px system-ui, sans-serif`;
    const c = camera(g);
    // Lines from the vanishing points to the ground point make the handles' meaning visible.
    if (c) {
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([4 * k, 4 * k]); ctx.lineWidth = k;
      const O = vp.toScreen(g.origin);
      for (const v of [{ x: g.vl, y: g.horizon }, ...(g.mode !== 1 ? [{ x: g.vr, y: g.horizon }] : []), ...(g.mode === 3 && g.vv ? [g.vv] : [])]) { const V = vp.toScreen(v); ctx.beginPath(); ctx.moveTo(O.x * k, O.y * k); ctx.lineTo(V.x * k, V.y * k); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    for (const [h, p] of this.handles()) {
      const q = vp.toScreen(p), x = q.x * k, y = q.y * k, hot = this.hot === h || this.drag?.h === h;
      const col = h === 'vl' || h === 'extL' ? PLANE_COLORS.L : h === 'vr' || h === 'extR' ? PLANE_COLORS.R : h === 'extH' ? PLANE_COLORS.L : h === 'origin' ? '#ffffff' : '#ff4f5e';
      ctx.lineWidth = 1.5 * k; ctx.strokeStyle = '#1b1b1b'; ctx.fillStyle = hot ? '#ffffff' : col;
      ctx.beginPath();
      const r = (hot ? 7 : 5.5) * k;
      if (h === 'origin') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
      else if (h.startsWith('ext') || h === 'horizon' || h === 'focal') ctx.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
      else ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      if (hot) {
        const t = this.label(h), tw = ctx.measureText(t).width + 12 * k;
        ctx.fillStyle = 'rgba(20,20,20,.9)'; ctx.fillRect(x + 12 * k, y - 22 * k, tw, 18 * k);
        ctx.fillStyle = '#fff'; ctx.fillText(t, x + 18 * k, y - 9 * k);
      }
    }
    ctx.restore();
    void planeAxes;
  }
}
