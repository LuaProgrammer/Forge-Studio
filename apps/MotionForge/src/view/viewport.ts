import { scrollBar } from '../ui/components/scrollbar';
import { BOX_SHAPES, boxAspect } from '../core/geometry/live-shapes';
import { RADIAL_KINDS, askShapeSize, pointsFor } from '../tools/shape-size';
import { setValue } from '../anim/keyframes';
import { Play } from '../anim/playback';
import { Keys } from '../app/keymap';
import { css } from '../core/color';
import { V } from '../core/geometry/path';
import { ancestorsOf, effAlive, effLocked, effVisible, isGroup, kidsOf, selectTarget, stepInto } from '../core/groups';
import { commit } from '../core/history';
import { addLayer, anchorWorld, removeLayer, selectLayer, selectMany, toggleSelect } from '../core/layer-ops';
import { evalLayer, getProp, isAnimated } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { P, newLayer, setStatic } from '../core/model/project';
import { SHAPE_KINDS } from '../core/model/schema';
import { $, clamp, cx, deep, fmtNum, h, mkCanvas } from '../core/util';
import { icon } from '../ui/icons';
import { NONE, solid } from '../demos/demos';
import { centerPath } from '../io/svg-import';
import { drawBackdrop } from '../render/backdrop';
import { drawLayerContent, renderComp, setSkipLayers } from '../render/draw';
import { layerBounds, layerShape, layerWorld, parentWorld } from '../render/geometry';
import { hitLayer } from '../render/hit';
import { Sheet } from '../sheet/sheet';
import { S, frames, isSel, layerById, selLayer, selLayers, tf, topSelLayers } from '../state/app-state';
import { SAVE_MENU } from '../ui/library/panel';
import { MASK_MENU } from '../core/mask';
import { FOLLOW_MENU, followTarget } from '../anim/follow-path';
import { Prefs } from '../state/prefs';
import { Tools } from '../tools/canvas-tools';
import { Measure } from '../tools/measure';
import { reverseSubAll } from '../tools/node-bar';
import { Nodes, enterNodeEdit } from '../tools/node-editor';
import { Pick } from '../tools/pick';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { Menu } from '../ui/components/menu';
import { toast } from '../ui/components/toast';
import { accentA, cssVar } from '../ui/theme';
import { UI } from '../ui/ui';
import { Grid } from './grid';
import { Guides } from './guides';
import { Onion } from './onion';
import { shapeHandles } from './shape-handles';
import { cornerDoubleTargets, cornerDragTo, cornerPress, cornerRelease, cornerSel, cornerTargets, cornerWidgets, cycleCornerStyle, drawCornerArc, drawWidgets, hitWidget, isDoubleClick, wkey } from './corner-widgets';
import { beginTextWidth, drawTextWidth, hitTextWidth, moveTextWidth, pointText, releaseTextWidth, widthTarget } from '../tools/text-width';
import { SAMPLE_TEXT } from '../tools/text-edit';
import { drawArcKnots, dragArcKnot, hitArcKnot, isEllipse, pressArcKnot, releaseArcKnot } from './arc-knots';
import { cornersDialog } from '../ui/dialogs/corners-dialog';
import { Snap } from './snap';
import { ModelGizmo, setGizmoLive } from '../model3d/gizmo';


/* ================= viewport ================= */
/* Ctrl-drag axis lock: follows the axis the pointer moved along most recently (like Inkscape) */
export function shiftAxis(D, e, p) {
  const last = D._lp || [p.sx, p.sy]; D._lp = [p.sx, p.sy];
  const r = D._rv || [0, 0]; D._rv = [r[0] * 0.75 + (p.sx - last[0]), r[1] * 0.75 + (p.sy - last[1])];
  if (!(e.ctrlKey || e.metaKey)) { D._ax = null; return null; }
  const ax = Math.abs(D._rv[0]), ay = Math.abs(D._rv[1]);
  if (Math.hypot(ax, ay) > 3 && (!D._ax || (D._ax === 'x' ? ay > ax * 2 : ax > ay * 2))) D._ax = ax >= ay ? 'x' : 'y';
  return D._ax || 'x';
}
export const View = {
  evtC0: null as any, hoverSnap: null as any,
  c: null, x: null, dpr: 1, vw: 0, vh: 0, req: false, hover: null, mouse: null, drag: null, hitCtx: cx(mkCanvas(4, 4)), lastClick: 0,
  init() {
    this.c = $('#view'); this.x = cx(this.c);
    new ResizeObserver(() => this.resize()).observe($('#viewport'));
    this.c.addEventListener('pointerdown', e => this.down(e));
    this.c.addEventListener('pointermove', e => this.move(e));
    this.c.addEventListener('pointerup', e => this.up(e));
    this.c.addEventListener('pointercancel', e => this.up(e));
    this.c.addEventListener('pointerleave', () => { this.mouse = null; this.hover = null; Builder.hover = -1; this.request(); });
    this.c.addEventListener('dblclick', e => this.dbl(e));
    this.c.addEventListener('wheel', e => this.wheel(e), { passive: false });
    this.c.addEventListener('contextmenu', e => this.ctxMenu(e));
    this.initScrollbars();
    setGizmoLive(() => UI.live());
  },
  /* ---------- scroll bars (VectorForge's canvas bars) ---------- */
  sbars: null as null | { update: () => void }[],
  initScrollbars() {
    const part = (axis: 0 | 1) => scrollBar(axis ? 'v' : 'h', () => {
      const e = this.scrollExtent(), v = e.view;
      return axis ? { pos: v.y - e.y0, len: v.h, total: e.y1 - e.y0 } : { pos: v.x - e.x0, len: v.w, total: e.x1 - e.x0 };
    }, d => { if (axis) S.panY -= d * S.zoom; else S.panX -= d * S.zoom; this.request(); }, () => 40 / S.zoom);
    const h2 = part(0), v2 = part(1);
    const corner = h('button', { class: 'cv-corner', tabindex: '-1', title: 'Fit the composition in the view', html: icon('fit', 10), onclick: () => this.fit() });
    $('#viewport').append(h2.el, v2.el, corner);
    this.sbars = [h2, v2];
  },
  /** What the bars span (composition units): the frame, the layers and what is in view, with half a view to spare. */
  scrollExtent() {
    const view = { x: -S.panX / S.zoom, y: -S.panY / S.zoom, w: this.vw / S.zoom, h: this.vh / S.zoom };
    let x0 = Math.min(0, view.x), y0 = Math.min(0, view.y), x1 = Math.max(P.w, view.x + view.w), y1 = Math.max(P.h, view.y + view.h);
    for (const L of P.layers) {
      if (L.type === 'null' || !L.visible) continue;
      try {
        const ev = evalLayer(L, S.t), m = layerWorld(L, S.t, ev), b = layerBounds(L, ev);
        for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) {
          const q = m.transformPoint(new DOMPoint(px, py));
          if (!Number.isFinite(q.x + q.y)) continue;
          x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
        }
      } catch { /* a layer with nothing to measure */ }
    }
    return { x0: x0 - view.w / 2, y0: y0 - view.h / 2, x1: x1 + view.w / 2, y1: y1 + view.h / 2, view };
  },
  /** As in VectorForge: the wheel scrolls, Ctrl+wheel (or a trackpad pinch) zooms, Shift+wheel scrolls sideways. */
  wheel(e: WheelEvent) {
    e.preventDefault();
    const r = this.c.getBoundingClientRect(), mult = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey || (Prefs.wheel === 'zoom' && !e.shiftKey)) {
      const f = Math.exp(-e.deltaY * mult * (e.ctrlKey ? 0.0025 : 0.0018));
      this.zoomAt(this.zoomClamp(S.zoom * f), e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (e.shiftKey && !e.deltaX) S.panX -= e.deltaY * mult;
    else { S.panX -= e.deltaX * mult; S.panY -= e.deltaY * mult; }
    this.request();
  },
  resize() { const r = $('#viewport').getBoundingClientRect(); this.dpr = devicePixelRatio || 1; this.vw = r.width; this.vh = r.height; this.c.width = Math.max(1, r.width * this.dpr); this.c.height = Math.max(1, r.height * this.dpr); if (S.fitPending) this.fit(); this.draw(); Sheet.resize && Sheet.resize(); },
  zoomClamp: z => clamp(z, 0.05, 32),
  fit() { if (S.mode === 'sheet') return Sheet.fit(); if (!this.vw) return; S.fitPending = false; const z = Math.min((this.vw - 80) / P.w, (this.vh - 80) / P.h); S.zoom = this.zoomClamp(z > 1 ? Math.floor(z * 4) / 4 : z); S.panX = (this.vw - P.w * S.zoom) / 2; S.panY = (this.vh - P.h * S.zoom) / 2; this.request(); UI.status(); },
  actual() { if (S.mode === 'sheet') return Sheet.actual(); this.zoomAt(1, this.vw / 2, this.vh / 2); this.center(); },
  center() { if (S.mode === 'sheet') return Sheet.center(); S.panX = (this.vw - P.w * S.zoom) / 2; S.panY = (this.vh - P.h * S.zoom) / 2; this.request(); },
  zoomAt(z, sx, sy) { if (S.mode === 'sheet') return Sheet.zoomAt(z, sx, sy); const k = z / S.zoom; S.panX = sx - (sx - S.panX) * k; S.panY = sy - (sy - S.panY) * k; S.zoom = z; this.request(); UI.status(); },
  zoomStep(d) { if (S.mode === 'sheet') return Sheet.zoomStep(d); const steps = [0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]; let z = S.zoom; if (d > 0) z = steps.find(s => s > S.zoom + 1e-6) || 32; else z = [...steps].reverse().find(s => s < S.zoom - 1e-6) || 0.05; this.zoomAt(z, this.vw / 2, this.vh / 2); },
  s2c(sx, sy) { return [(sx - S.panX) / S.zoom, (sy - S.panY) / S.zoom]; },
  c2s(x, y) { return [S.panX + x * S.zoom, S.panY + y * S.zoom]; },
  evt(e) { const r = this.c.getBoundingClientRect(); const sx = e.clientX - r.left, sy = e.clientY - r.top; return { sx, sy, c: this.s2c(sx, sy) }; },
  request() { if (this.req) return; this.req = true; requestAnimationFrame(() => { this.req = false; this.draw(); }); },
  base() { const d = this.dpr; return new DOMMatrix([d * S.zoom, 0, 0, d * S.zoom, d * S.panX, d * S.panY]); },
  draw() {
    const x = this.x, d = this.dpr; if (!x || S.mode !== 'animate') { if (x) ModelGizmo.draw(this); return; }
    if (this.sbars) for (const b of this.sbars) b.update();
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    x.fillStyle = cssVar('paste') || '#282828'; x.fillRect(0, 0, this.c.width, this.c.height);
    const [x0, y0] = this.c2s(0, 0), W = P.w * S.zoom, H = P.h * S.zoom;
    x.setTransform(d, 0, 0, d, 0, 0);
    if (!P.bg) drawBackdrop(x, x0, y0, W, H, 8);
    if (P.bg) { x.fillStyle = css(P.bg); x.fillRect(x0, y0, W, H); }
    try { Onion.draw(x); } catch (err) { console.error(err); }
    x.setTransform(d, 0, 0, d, 0, 0);
    // While the shape builder is open its shapes are drawn as pieces and the rest of the composition fades.
    setSkipLayers(Builder.hidden);
    try { renderComp(x, S.t, this.base(), { noBg: true }); } catch (err) { console.error(err); }
    setSkipLayers(null);
    x.setTransform(d, 0, 0, d, 0, 0);
    if (Builder.st) { x.fillStyle = cssVar('paste') || '#282828'; x.globalAlpha = 1 - clamp(Builder.opts.canvasOpacity, 0, 100) / 100; x.fillRect(0, 0, this.vw, this.vh); x.globalAlpha = 1; }
    if (Prefs.grid) Grid.draw(x, x0, y0, W, H);
    x.strokeStyle = 'rgba(0,0,0,.6)'; x.lineWidth = 1; x.strokeRect(Math.round(x0) - 0.5, Math.round(y0) - 0.5, Math.round(W) + 1, Math.round(H) + 1);
    Guides.draw(x);
    this.overlays(x);
    Guides.drawRulers(x);
    if (typeof TextEdit !== 'undefined') TextEdit.position();
    // The 3D model's turning rings sit over everything else.
    try { ModelGizmo.draw(this); } catch (err) { console.error(err); }
  },
  drawGrid(x, x0, y0, W, H) {
    const g = Prefs.gridSize * S.zoom; if (g < 5) return;
    x.save(); x.beginPath(); x.rect(x0, y0, W, H); x.clip();
    x.strokeStyle = 'rgba(255,255,255,.15)'; x.lineWidth = 1; x.beginPath();
    for (let gx = x0; gx <= x0 + W + 0.5; gx += g) { const X = Math.round(gx) + 0.5; x.moveTo(X, y0); x.lineTo(X, y0 + H); }
    for (let gy = y0; gy <= y0 + H + 0.5; gy += g) { const Y = Math.round(gy) + 0.5; x.moveTo(x0, Y); x.lineTo(x0 + W, Y); }
    x.stroke(); x.restore();
  },
  W(L) { return layerWorld(L, S.t); },
  T(M) { return (vx, vy) => { const q = M.transformPoint(new DOMPoint(vx, vy)); return this.c2s(q.x, q.y); }; },
  layerScreenQuad(L, ev) {
    const m = layerWorld(L, S.t, ev), b = layerBounds(L, ev), T = this.T(m);
    return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(p => T(p[0], p[1]));
  },
  overlays(x) {
    const acc = cssVar('accent') || '#7b61ff';
    if (Builder.st) { Builder.draw(x); return; }
    const editing = S.textEdit;
    const hv = this.hover && !isSel(this.hover) ? layerById(this.hover) : null;
    if (hv && !this.drag && !editing) { const q = this.layerScreenQuad(hv, evalLayer(hv, S.t)); x.strokeStyle = acc; x.globalAlpha = .55; x.lineWidth = 1; x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.stroke(); x.globalAlpha = 1; }
    // empty groups: show a small cross so they can be found
    for (const L of P.layers) if (L.type === 'null' && L.visible && effAlive(L, S.t) && !kidsOf(L.id).length) { const ev = evalLayer(L, S.t), T = this.T(layerWorld(L, S.t, ev)), c = T(ev.anchor[0], ev.anchor[1]); x.strokeStyle = L.id === S.sel ? acc : 'rgba(200,200,200,.7)'; x.lineWidth = 1; x.strokeRect(c[0] - 8, c[1] - 8, 16, 16); x.beginPath(); x.moveTo(c[0] - 4, c[1]); x.lineTo(c[0] + 4, c[1]); x.moveTo(c[0], c[1] - 4); x.lineTo(c[0], c[1] + 4); x.stroke(); }
    const sels = selLayers();
    if (sels.length > 1 && !editing) {
      x.strokeStyle = acc; x.lineWidth = 1; x.globalAlpha = .55;
      for (const SL of sels) { const q = this.layerScreenQuad(SL, evalLayer(SL, S.t)); x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.stroke(); }
      x.globalAlpha = 1; const b = this.groupBox();
      if (b && S.tool === 'select') { const q = this.groupCorners(b); x.setLineDash([5, 3]); x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.stroke(); x.setLineDash([]); if (this.rotating()) this.drawRotateHandles(x, q, acc); else this.drawHandles(x, q); const c = this.c2s(b.x + b.w / 2, b.y + b.h / 2); x.beginPath(); x.moveTo(c[0] - 5, c[1]); x.lineTo(c[0] + 5, c[1]); x.moveTo(c[0], c[1] - 5); x.lineTo(c[0], c[1] + 5); x.stroke(); }
    }
    const L = sels.length === 1 ? selLayer() : null;
    if (L && !editing) {
      const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev), PM = parentWorld(L, S.t);
      if (followTarget(L)) {
        // Moving along a path: where it travels over the composition.
        x.save(); x.strokeStyle = acc; x.globalAlpha = .7; x.setLineDash([3, 3]); x.beginPath();
        const n = Math.min(frames(), 600); for (let f = 0; f <= n; f++) { const t = P.duration * f / n, p = evalLayer(L, t).position, pm = parentWorld(L, t).transformPoint(new DOMPoint(p[0], p[1])), s = this.c2s(pm.x, pm.y); f ? x.lineTo(s[0], s[1]) : x.moveTo(s[0], s[1]); }
        x.stroke(); x.restore();
      } else if (isAnimated(L, 'position')) {
        x.save(); x.strokeStyle = acc; x.globalAlpha = .7; x.setLineDash([3, 3]); x.beginPath();
        const n = frames(); for (let f = 0; f <= n; f++) { const p = evalProp(L, 'position', tf(f)), pm = parentWorld(L, tf(f)).transformPoint(new DOMPoint(p[0], p[1])), s = this.c2s(pm.x, pm.y); f ? x.lineTo(s[0], s[1]) : x.moveTo(s[0], s[1]); }
        x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
        for (const k of L.props.position.k) { const pm = parentWorld(L, k.t).transformPoint(new DOMPoint(k.v[0], k.v[1])), s = this.c2s(pm.x, pm.y); x.fillStyle = acc; x.beginPath(); x.arc(s[0], s[1], 3.5, 0, 7); x.fill(); }
        x.restore();
      }
      const nodeMode = S.tool === 'node' && S.nodeEdit === L.id;
      if (!nodeMode && !(S.tool === 'pen' && S.pen)) {
        const q = this.layerScreenQuad(L, ev);
        x.strokeStyle = acc; x.lineWidth = 1; x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.stroke();
        if (S.tool === 'select' && L.type !== 'null' && this.rotating()) this.drawRotateHandles(x, q, acc);
        else if (S.tool === 'select' && L.type !== 'null') {
          this.drawHandles(x, q);
          const T = this.T(M);
          for (const hd of shapeHandles(L, ev)) { const s = T(hd.pos[0], hd.pos[1]); x.fillStyle = acc; x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(s[0], s[1] - 5.5); x.lineTo(s[0] + 5.5, s[1]); x.lineTo(s[0], s[1] + 5.5); x.lineTo(s[0] - 5.5, s[1]); x.closePath(); x.fill(); x.stroke(); }
        }
      }
      // anchor
      const a = this.T(M)(ev.anchor[0], ev.anchor[1]);
      if (this.rotating()) this.drawRotationCenter(x, a, acc);
      else if (!nodeMode && S.tool !== 'gradient' && !(S.tool === 'pen' && S.pen)) {
        x.strokeStyle = '#000'; x.lineWidth = 3; x.beginPath(); x.arc(a[0], a[1], 4, 0, 7); x.moveTo(a[0] - 8, a[1]); x.lineTo(a[0] + 8, a[1]); x.moveTo(a[0], a[1] - 8); x.lineTo(a[0], a[1] + 8); x.stroke();
        x.strokeStyle = '#fff'; x.lineWidth = 1; x.beginPath(); x.arc(a[0], a[1], 4, 0, 7); x.moveTo(a[0] - 8, a[1]); x.lineTo(a[0] + 8, a[1]); x.moveTo(a[0], a[1] - 8); x.lineTo(a[0], a[1] + 8); x.stroke();
      }
      if (nodeMode && L.type === 'path') Nodes.draw(x, L, ev, acc);
      // A live shape being node-edited keeps its settings: show its outline, corner widgets and ellipse knots.
      if (nodeMode && L.type === 'shape') {
        const T = this.T(M);
        x.strokeStyle = acc; x.lineWidth = 1.2;
        for (const sp of layerShape(L, ev) || []) {
          const p = sp.p, n = p.length; if (!n) continue;
          x.beginPath(); const s0 = T(p[0][0], p[0][1]); x.moveTo(s0[0], s0[1]);
          for (let i = 0; i < (sp.c ? n : n - 1); i++) { const a = p[i], b = p[(i + 1) % n], c1 = T(a[0] + a[4], a[1] + a[5]), c2 = T(b[0] + b[2], b[1] + b[3]), e = T(b[0], b[1]); x.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], e[0], e[1]); }
          if (sp.c) x.closePath(); x.stroke();
        }
      }
    }
    const ws = this.widgets();
    if (ws.length) { const d = this.drag?.type === 'corner' ? this.drag.cd : null; if (d?.moved) drawCornerArc(x, d.w, d.r); drawWidgets(x, ws, d?.moved ? d.w : null); }
    const kl = this.knotLayer();
    if (kl) drawArcKnots(x, kl, this.drag?.type === 'arc' ? this.drag.ad.which : this.knotHover);
    this.drawPen(x, acc);
    if (this.drag && this.drag.type === 'shape') {
      const r = this.drag.rect; if (r && r.w > 0.5 && r.h > 0.5) { try { const G = this.shapeFromRect(r, S.shapeKind, this.drag.extra); x.save(); x.setTransform(this.base()); x.globalAlpha = 0.9; drawLayerContent(x, G, evalLayer(G, S.t), S.t); x.restore(); } catch (err) { } const a = this.c2s(r.x, r.y), b = this.c2s(r.x + r.w, r.y + r.h); x.strokeStyle = acc; x.setLineDash([4, 3]); x.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); x.setLineDash([]); }
    }
    if (this.drag && (this.drag.type === 'marquee' || this.drag.type === 'lmarquee') && this.drag.r) { const r = this.drag.r; x.fillStyle = accentA(0.12); x.strokeStyle = acc; x.setLineDash([3, 3]); x.fillRect(r.x, r.y, r.w, r.h); x.strokeRect(r.x + .5, r.y + .5, r.w, r.h); x.setLineDash([]); }
    if (this.drag?.type === 'textbox' && this.drag.boxed) { const a = this.c2s(this.drag.c0[0], this.drag.c0[1]), b = this.c2s(this.drag.c1[0], this.drag.c1[1]); x.strokeStyle = acc; x.lineWidth = 1; x.setLineDash([4, 3]); x.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])); x.setLineDash([]); }
    drawTextWidth(x, this.drag?.type === 'textwidth' || (!!this.mouse && !!hitTextWidth(this.mouse.sx, this.mouse.sy)));
    Snap.drawInd(x);
    Measure.draw(x);
    if (Tools[S.tool] && Tools[S.tool].overlay && S.tool !== 'builder') Tools[S.tool].overlay(x, acc);
    // value tooltip while dragging a handle
    if (this.drag && this.drag.tip && this.mouse) { const t = this.drag.tip(); x.font = '11px system-ui'; const w = x.measureText(t).width + 12; x.fillStyle = 'rgba(0,0,0,.75)'; x.fillRect(this.mouse.sx + 14, this.mouse.sy + 14, w, 20); x.fillStyle = '#fff'; x.fillText(t, this.mouse.sx + 20, this.mouse.sy + 28); }
  },
  /* ---------- live corners and ellipse knots (VectorForge's) ---------- */
  knotHover: null as any,
  /** The one selected layer the on-canvas editors work on. */
  editLayer() { return !S.textEdit && !S.pen && selLayers().length === 1 ? selLayer() : null; },
  /** Corner widgets: the Select tool on live shapes; the Node tool on the shape or path being edited. */
  widgets() {
    const L = this.editLayer();
    if (!L) return [];
    if (S.tool === 'select') return L.type === 'shape' && !this.rotating() ? cornerWidgets(L) : [];
    if (S.tool !== 'node' || S.nodeEdit !== L.id) return [];
    const all = cornerWidgets(L);
    // A path with very many corners shows only those of the selected nodes.
    return all.length > 80 && S.selVerts.size ? cornerWidgets(L, S.selVerts) : all;
  },
  /** Inkscape's ellipse knots show in the Ellipse tool and the Node tool, as in VectorForge. */
  knotLayer() {
    const L = this.editLayer();
    if (!L || !isEllipse(L)) return null;
    return (S.tool === 'shape' && S.shapeKind === 'ellipse') || (S.tool === 'node' && S.nodeEdit === L.id) ? L : null;
  },
  /** A press on a corner widget or an ellipse knot. True when it was one. */
  liveDown(e, p) {
    const kl = this.knotLayer(), knot = kl && hitArcKnot(kl, p.sx, p.sy);
    if (knot) {
      const ad = pressArcKnot(kl, knot, p.c, e.shiftKey);
      if (ad) this.drag = { type: 'arc', ad, tip: () => this.drag?.text || '' }; else { UI.live(); this.request(); }
      return true;
    }
    const all = this.widgets(), w = hitWidget(all, p.sx, p.sy);
    if (!w) return false;
    // Picked corners that are no longer on screen don't count.
    const shown = new Set(all.map(wkey)); for (const k of cornerSel) if (!shown.has(k)) cornerSel.delete(k);
    const L = selLayer();
    if (e.ctrlKey || e.metaKey) { toast(`Corners: ${cycleCornerStyle(L, cornerTargets(all))} · Ctrl+click again for the next style`); UI.refreshAll(); this.request(); return true; }
    if (isDoubleClick(w, p.sx, p.sy)) { cornersDialog(L, cornerDoubleTargets(w, all)); this.request(); return true; }
    const cd = cornerPress(L, w, all, e.shiftKey);
    if (cd) this.drag = { type: 'corner', cd, tip: () => `Radius: ${fmtNum(cd.r, 1)}` };
    this.request();
    return true;
  },
  /* ---------- Inkscape's two handle sets (VectorForge's Select tool) ---------- */
  /** The selection whose handles are the rotate ones: clicking a selected layer again switches between the two. */
  rotKey: '',
  selKey() { return selLayers().map((l) => l.id).join(','); },
  rotating() { return S.tool === 'select' && !!this.rotKey && this.rotKey === this.selKey(); },
  /** A curved double arrow around a corner (`out`: the direction away from the center). */
  rotateArrow(x, p, out: number, acc: string) {
    const R = 8.5, w = 1.6, A = 0.85, cx = -R + 1.5;
    x.save(); x.translate(p[0], p[1]); x.rotate(out); x.translate(5, 0);
    x.beginPath(); x.arc(cx, 0, R + w, -A, A); x.arc(cx, 0, R - w, A, -A, true); x.closePath();
    for (const sg of [-1, 1]) {
      const a = A * sg, ex = cx + R * Math.cos(a), ey = R * Math.sin(a), tx = -Math.sin(a) * sg, ty = Math.cos(a) * sg, nx = Math.cos(a), ny = Math.sin(a);
      x.moveTo(ex + tx * 5.5, ey + ty * 5.5); x.lineTo(ex + nx * 4.2 - tx * 0.5, ey + ny * 4.2 - ty * 0.5); x.lineTo(ex - nx * 4.2 - tx * 0.5, ey - ny * 4.2 - ty * 0.5); x.closePath();
    }
    x.strokeStyle = acc; x.lineWidth = 2; x.stroke(); x.fillStyle = '#fff'; x.fill();
    x.restore();
  },
  drawRotateHandles(x, q, acc) {
    const cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2;
    for (const p of q) this.rotateArrow(x, p, Math.atan2(p[1] - cy, p[0] - cx), acc);
  },
  /** The rotation center (the layer's anchor): a ring with four ticks, drawn while the rotate handles show. */
  drawRotationCenter(x, a, acc) {
    x.save();
    for (const [color, width] of [['#fff', 3.4], [acc, 1.4]] as const) {
      x.strokeStyle = color; x.lineWidth = width;
      x.beginPath(); x.arc(a[0], a[1], 4.6, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { x.moveTo(a[0] + dx * 4.6, a[1] + dy * 4.6); x.lineTo(a[0] + dx * 9, a[1] + dy * 9); }
      x.stroke();
    }
    x.restore();
  },
  /* ---------- hit helpers ---------- */
  hitTransform(L, e) {
    const ev = evalLayer(L, S.t), q = this.layerScreenQuad(L, ev), M = layerWorld(L, S.t, ev), a = this.T(M)(ev.anchor[0], ev.anchor[1]);
    const T = this.T(M);
    // The rotate handles: the corners turn the layer, the ◎ moves its center.
    if (this.rotating()) {
      if (Math.hypot(a[0] - e.sx, a[1] - e.sy) <= 9) return { type: 'pivot' };
      for (let i = 0; i < 4; i++) if (Math.hypot(q[i][0] - e.sx, q[i][1] - e.sy) < 14) return { type: 'rotate', i };
    }
    const hs = this.rotating() ? [] : shapeHandles(L, ev); for (let i = 0; i < hs.length; i++) { const s = T(hs[i].pos[0], hs[i].pos[1]); if (Math.hypot(s[0] - e.sx, s[1] - e.sy) < 7) return { type: 'shapeHandle', h: hs[i], i }; }
    const h8 = this.rotating() ? [] : this.handles8(q); for (let i = 0; i < h8.length; i++) { const d = Math.hypot(h8[i][0] - e.sx, h8[i][1] - e.sy); if (d < 7) return { type: 'scale', i }; }
    for (let i = 0; i < 4; i++) { const d = Math.hypot(q[i][0] - e.sx, q[i][1] - e.sy); const out = Math.hypot(q[i][0] - a[0], q[i][1] - a[1]) < Math.hypot(e.sx - a[0], e.sy - a[1]); if (d < 22 && out) return { type: 'rotate', i }; }
    return null;
  },
  /* 8 resize handles of a box given its 4 corners [tl,tr,br,bl]: corners 0-3, edges 4-7 (top,right,bottom,left) */
  handles8(q) { const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; return [...q, m(q[0], q[1]), m(q[1], q[2]), m(q[2], q[3]), m(q[3], q[0])]; },
  localHandles(b) { const cx0 = b.x + b.w / 2, cy0 = b.y + b.h / 2; return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [cx0, b.y], [b.x + b.w, cy0], [cx0, b.y + b.h], [b.x, cy0]]; },
  oppHandle: i => i < 4 ? (i + 2) % 4 : 4 + ((i - 4 + 2) % 4),
  axisOf: i => i < 4 ? [1, 1] : (i % 2 === 0 ? [0, 1] : [1, 0]),
  drawHandles(x, q) { for (const p of this.handles8(q)) { x.fillStyle = '#fff'; x.fillRect(p[0] - 3.5, p[1] - 3.5, 7, 7); x.strokeRect(p[0] - 3.5, p[1] - 3.5, 7, 7); } },
  scaleFactors(i, m, h, o, e) {
    const ax = this.axisOf(i); let fx = ax[0] && Math.abs(h[0] - o[0]) > 1e-6 ? (m[0] - o[0]) / (h[0] - o[0]) : 1, fy = ax[1] && Math.abs(h[1] - o[1]) > 1e-6 ? (m[1] - o[1]) / (h[1] - o[1]) : 1;
    if (e.ctrlKey || e.metaKey) { if (i < 4) { const f = Math.abs(fx) > Math.abs(fy) ? fx : fy; fx = fy = f; } else if (ax[0]) fy = Math.abs(fx); else fx = Math.abs(fy); }
    return [fx, fy];
  },
  groupBox() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const L of selLayers()) { const ev = evalLayer(L, S.t), m = layerWorld(L, S.t, ev), b = layerBounds(L, ev); for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) { const q = m.transformPoint(new DOMPoint(px, py)); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } }
    return isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  },
  groupCorners(b) { return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(p => this.c2s(p[0], p[1])); },
  hitGroup(e) {
    const b = this.groupBox(); if (!b) return null; const q = this.groupCorners(b), c = this.c2s(b.x + b.w / 2, b.y + b.h / 2);
    if (this.rotating()) { for (let i = 0; i < 4; i++) if (Math.hypot(q[i][0] - e.sx, q[i][1] - e.sy) < 14) return { type: 'rotate', i }; }
    const h8 = this.rotating() ? [] : this.handles8(q); for (let i = 0; i < h8.length; i++) if (Math.hypot(h8[i][0] - e.sx, h8[i][1] - e.sy) < 7) return { type: 'scale', i };
    for (let i = 0; i < 4; i++) { const d = Math.hypot(q[i][0] - e.sx, q[i][1] - e.sy), out = Math.hypot(q[i][0] - c[0], q[i][1] - c[1]) < Math.hypot(e.sx - c[0], e.sy - c[1]); if (d < 22 && out) return { type: 'rotate', i }; }
    return null;
  },
  moveItems() { return topSelLayers().filter(l => !l.locked).map(L => { const ev = evalLayer(L, S.t); return { L, pos0: deep(ev.position), rot0: ev.rotation, scale0: deep(ev.scale), aw0: anchorWorld(L) }; }); },
  toLocal(L, c) { const m = layerWorld(L, S.t).inverse(), q = m.transformPoint(new DOMPoint(c[0], c[1])); return [q.x, q.y]; },
  /* convert a comp-space delta into the layer's parent space */
  toParentDelta(L, d) { const m = parentWorld(L, S.t); const inv = new DOMMatrix([m.a, m.b, m.c, m.d, 0, 0]).inverse(); const q = inv.transformPoint(new DOMPoint(d[0], d[1])); return [q.x, q.y]; },
  /* ---------- pointer ---------- */
  down(e) {
    Menu.close();
    // A press on the 3D model's turning rings is theirs.
    if (e.button === 0 && ModelGizmo.busy()) return;
    // The text width handle works while typing too, without ending it.
    if (e.button === 0 && !Keys.space) {
      const p0 = this.evt(e), TL = hitTextWidth(p0.sx, p0.sy);
      if (TL) {
        e.preventDefault(); this.c.setPointerCapture(e.pointerId);
        if (e.altKey && TL.boxWidth) { pointText(TL); TextEdit.position(); UI.live(); this.request(); return; }
        const wd = beginTextWidth(TL);
        this.drag = { type: 'textwidth', wd, tip: () => `${fmtNum(TL.boxWidth || 0, 0)} wide` };
        return;
      }
    }
    if (S.textEdit) { TextEdit.finish(); }
    const ae = document.activeElement as HTMLElement | null; if (ae && ae !== document.body && ae.blur) ae.blur();
    const p = this.evt(e); this.c.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 0 && (Keys.space || S.tool === 'hand')) { this.drag = { type: 'pan', sx: p.sx, sy: p.sy, px: S.panX, py: S.panY }; Keys.spaceUsed = true; this.c.style.cursor = 'grabbing'; return; }
    if (e.button === 2) { if (S.pen) { this.finishPen(); e.preventDefault(); } return; }
    if (e.button !== 0) return;
    if (S.playing) Play.stop();
    if (Pick.active) { const hit = hitLayer(p.c, S.t, this.hitCtx); if (hit) Pick.choose(hit); else toast('Click on a layer (or its row in the timeline)'); return; }
    if (Guides.down(e, p)) return;
    const tool = S.tool, L = selLayer();
    if ((tool === 'select' || tool === 'node' || tool === 'shape') && this.liveDown(e, p)) return;
    if (Tools[tool]) return Tools[tool].down(e, p);
    if (tool === 'pen') return this.penDown(e, p);
    if (tool === 'node') return Nodes.down(e, p);
    if (tool === 'shape') { const c0 = e.altKey ? p.c : Snap.point(p.c, {}); this.drag = { type: 'shape', c0, rect: null }; return; }
    if (tool === 'text') return this.textDown(p);
    // select tool
    const sels = selLayers();
    if (sels.length > 1) {
      const gh = this.hitGroup(p);
      if (gh) { const b = this.groupBox(); this.drag = { type: 'g' + gh.type, c0: p.c, hi: gh.i, box: b, pivot: [b.x + b.w / 2, b.y + b.h / 2], items: this.moveItems() }; return; }
    } else if (L && !L.locked) {
      const hh = this.hitTransform(L, p);
      if (hh) {
        if (hh.type === 'pivot') { Tools.anchor.start(L, e, p); return; }
        const ev = evalLayer(L, S.t);
        if (hh.type === 'shapeHandle') { this.drag = { type: 'shapeHandle', L, h: hh.h, tip: () => `${hh.h.label}${hh.h.round && Keys.alt ? ' (all corners)' : ''}: ${fmtNum(hh.h.get(), 1)}` }; return; }
        this.drag = { type: hh.type, L, c0: p.c, hi: hh.i, ev0: deep(ev), world0: layerWorld(L, S.t, ev), b: layerBounds(L, ev) }; return;
      }
    }
    // Alt+click goes straight to an item inside a group.
    const leaf = hitLayer(p.c, S.t, this.hitCtx);
    let hit = e.altKey && leaf ? leaf : selectTarget(leaf);
    if (hit) {
      // A click (no drag) on what is already selected switches between the scale and the rotate handles.
      const toggle = isSel(hit.id) && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
      if (e.shiftKey) { toggleSelect(hit.id); if (!isSel(hit.id)) return; }
      else if (!isSel(hit.id)) selectLayer(hit.id);
      else if (S.sel !== hit.id) { S.sel = hit.id; UI.refreshProps(); }
      this.drag = { type: 'move', L: hit, c0: p.c, anchor0: anchorWorld(hit), items: this.moveItems(), moved: false, toggle };
    } else {
      const add = e.shiftKey || e.ctrlKey || e.metaKey;
      if (!add) selectLayer(null);
      this.drag = { type: 'lmarquee', x0: p.sx, y0: p.sy, r: null, add };
    }
  },
  move(e) {
    const p = this.evt(e); this.mouse = p;
    const D = this.drag;
    if (!D && ModelGizmo.busy()) { this.c.style.cursor = 'grab'; return; }
    if (!D) {
      let cur = 'default';
      const rz = Guides.inRuler(p), gi = rz ? null : (['select', 'node', 'anchor'].includes(S.tool) ? Guides.hit(p) : null);
      if (gi !== Guides.hover) { Guides.hover = gi; this.request(); }
      if (Guides.on()) this.request();
      if (rz || gi != null) { this.c.style.cursor = rz === 'top' ? 'ns-resize' : rz === 'left' ? 'ew-resize' : rz ? 'context-menu' : P.guides[gi].a === 'x' ? 'ew-resize' : 'ns-resize'; UI.status(p.c); return; }
      if (S.tool === 'select') {
        const L = selLayer(), many = selLayers().length > 1;
        const rc = i => i < 4 ? (i % 2 ? 'nesw-resize' : 'nwse-resize') : (i % 2 ? 'ew-resize' : 'ns-resize');
        if (many) { const gh = this.hitGroup(p); if (gh) cur = gh.type === 'scale' ? rc(gh.i) : 'alias'; }
        else if (L) { const hh = this.hitTransform(L, p); if (hh) cur = hh.type === 'scale' ? rc(hh.i) : hh.type === 'rotate' ? 'alias' : hh.type === 'pivot' ? 'move' : 'pointer'; }
        const hv = selectTarget(hitLayer(p.c, S.t, this.hitCtx)); const id = hv ? hv.id : null;
        if (id !== this.hover) { this.hover = id; this.request(); }
        if (cur === 'default' && hv) cur = 'move';
      } else if (S.tool === 'node') cur = Nodes.cursor(p);
      else if (Tools[S.tool]) cur = Tools[S.tool].cursor(p);
      if (S.tool === 'builder') Builder.move(e, p, false);
      else cur = S.tool === 'hand' || Keys.space ? 'grab' : 'crosshair';
      const kl = this.knotLayer(), knot = kl ? hitArcKnot(kl, p.sx, p.sy) : null;
      if (knot !== this.knotHover) { this.knotHover = knot; this.request(); }
      if (knot || ((S.tool === 'select' || S.tool === 'node') && hitWidget(this.widgets(), p.sx, p.sy))) cur = 'pointer';
      if (widthTarget()) { if (hitTextWidth(p.sx, p.sy)) cur = 'ew-resize'; this.request(); }
      this.c.style.cursor = cur;
      if (S.pen) { const c = this.penPoint(p, e); p.snapped = this.c2s(c[0], c[1]); p.closing = this.penCloseHit(p); if (p.closing) { Snap.clear(); this.c.style.cursor = 'pointer'; } this.hoverSnap = true; this.request(); }
      else if (['shape', 'line', 'pen', 'text'].includes(S.tool) && Prefs.snap) { this.hoverSnap = true; Snap.point(p.c, e); this.request(); } else if (this.hoverSnap) { this.hoverSnap = false; Snap.clear(); this.request(); }
      UI.status(p.c);
      return;
    }
    UI.status(p.c);
    if (D.type === 'pan') { S.panX = D.px + p.sx - D.sx; S.panY = D.py + p.sy - D.sy; this.request(); return; }
    if (D.tool) { Tools[D.tool].move(e, p, D); return; }
    if (D.type === 'guide') { Guides.move(e, p, D); return; }
    if (D.type === 'move') {
      let dx = p.c[0] - D.c0[0], dy = p.c[1] - D.c0[1];
      if (!D.moved && Math.hypot(dx, dy) * S.zoom < 3) return; D.moved = true;
      const lockA = shiftAxis(D, e, p); if (lockA === 'x') dy = 0; else if (lockA === 'y') dx = 0;
      const dc = Snap.move(D, dx, dy, e, lockA); if (lockA === 'x') dc[1] = 0; else if (lockA === 'y') dc[0] = 0;
      for (const it of D.items) { const d = this.toParentDelta(it.L, dc); setValue(it.L, 'position', [Math.round((it.pos0[0] + d[0]) * 100) / 100, Math.round((it.pos0[1] + d[1]) * 100) / 100]); }
      UI.live(); return;
    }
    if (D.type === 'lmarquee') { D.r = { x: Math.min(D.x0, p.sx), y: Math.min(D.y0, p.sy), w: Math.abs(p.sx - D.x0), h: Math.abs(p.sy - D.y0) }; this.request(); return; }
    if (D.type === 'grotate' || D.type === 'gscale') {
      const pv = D.pivot;
      if (D.type === 'grotate') {
        let ang = (Math.atan2(p.c[1] - pv[1], p.c[0] - pv[0]) - Math.atan2(D.c0[1] - pv[1], D.c0[0] - pv[0])) * 180 / Math.PI; if (e.ctrlKey || e.metaKey) ang = Math.round(ang / 15) * 15;
        const r = ang * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
        for (const it of D.items) { const dx = it.aw0[0] - pv[0], dy = it.aw0[1] - pv[1], nw = [pv[0] + dx * cs - dy * sn, pv[1] + dx * sn + dy * cs], d = this.toParentDelta(it.L, [nw[0] - it.aw0[0], nw[1] - it.aw0[1]]); setValue(it.L, 'position', [Math.round((it.pos0[0] + d[0]) * 100) / 100, Math.round((it.pos0[1] + d[1]) * 100) / 100]); setValue(it.L, 'rotation', Math.round((it.rot0 + ang) * 100) / 100); }
        D.tip = () => `${fmtNum(ang, 1)}°`;
      } else {
        const lh = this.localHandles(D.box), h0 = lh[D.hi], o = e.shiftKey ? pv : lh[this.oppHandle(D.hi)];
        const [fx, fy] = this.scaleFactors(D.hi, p.c, h0, o, e);
        for (const it of D.items) { const nw = [o[0] + (it.aw0[0] - o[0]) * fx, o[1] + (it.aw0[1] - o[1]) * fy], d = this.toParentDelta(it.L, [nw[0] - it.aw0[0], nw[1] - it.aw0[1]]); setValue(it.L, 'position', [Math.round((it.pos0[0] + d[0]) * 100) / 100, Math.round((it.pos0[1] + d[1]) * 100) / 100]); setValue(it.L, 'scale', [Math.round(it.scale0[0] * fx * 10) / 10, Math.round(it.scale0[1] * fy * 10) / 10]); }
        D.tip = () => `${fmtNum(fx * 100, 1)}% × ${fmtNum(fy * 100, 1)}%`;
      }
      UI.live(); return;
    }
    if (D.type === 'shapeHandle') { D.h.drag(this.toLocal(D.L, p.c), e); UI.live(); return; }
    if (D.type === 'corner') { cornerDragTo(D.cd, p.c); UI.live(); return; }
    if (D.type === 'textwidth') { moveTextWidth(D.wd, p.c, e.shiftKey); TextEdit.position(); UI.live(); return; }
    if (D.type === 'textbox') { D.c1 = Snap.point(p.c, e); D.boxed = D.boxed || Math.hypot(p.sx - D.sx, p.sy - D.sy) > 6; this.request(); return; }
    if (D.type === 'arc') { D.text = dragArcKnot(D.ad, p.c, { ctrl: e.ctrlKey || e.metaKey, alt: e.altKey }); UI.live(); return; }
    if (D.type === 'scale' || D.type === 'rotate') {
      const ev = D.ev0, aw = D.world0.transformPoint(new DOMPoint(ev.anchor[0], ev.anchor[1])), pos = [aw.x, aw.y];
      if (D.type === 'rotate') {
        const a0 = Math.atan2(D.c0[1] - pos[1], D.c0[0] - pos[0]), a1 = Math.atan2(p.c[1] - pos[1], p.c[0] - pos[0]);
        let r = ev.rotation + (a1 - a0) * 180 / Math.PI; if (e.ctrlKey || e.metaKey) r = Math.round(r / 15) * 15;
        setValue(D.L, 'rotation', Math.round(r * 100) / 100); D.tip = () => `${fmtNum(evalProp(D.L, 'rotation', S.t), 1)}°`;
      } else {
        // resize: opposite handle stays put (Shift: from the center); free by default, Ctrl keeps the ratio
        const lh = this.localHandles(D.b), h0 = lh[D.hi], o = e.shiftKey ? [D.b.x + D.b.w / 2, D.b.y + D.b.h / 2] : lh[this.oppHandle(D.hi)];
        const pc = Snap.point(p.c, e, { skip: new Set([D.L.id]) }), mq = D.world0.inverse().transformPoint(new DOMPoint(pc[0], pc[1]));
        const [fx, fy] = this.scaleFactors(D.hi, [mq.x, mq.y], h0, o, e);
        if (D.L.type === 'shape' && (D.L.kind === 'rect' || D.L.kind === 'ellipse' || BOX_SHAPES[D.L.kind])) {
          // shapes with a Size change their size instead of scaling, so strokes and corners stay crisp
          const sz = [Math.max(1, Math.round(Math.abs(ev.size[0] * fx) * 10) / 10), Math.max(1, Math.round(Math.abs(ev.size[1] * fy) * 10) / 10)], fxs = sz[0] / ev.size[0], fys = sz[1] / ev.size[1];
          const o2 = [o[0] * fxs, o[1] * fys], ev1 = Object.assign({}, ev, { size: sz }), M1 = layerWorld(D.L, S.t, ev1);
          const w0 = D.world0.transformPoint(new DOMPoint(o[0], o[1])), w1 = M1.transformPoint(new DOMPoint(o2[0], o2[1])), d = this.toParentDelta(D.L, [w0.x - w1.x, w0.y - w1.y]);
          setValue(D.L, 'size', sz); setValue(D.L, 'position', [Math.round((ev.position[0] + d[0]) * 100) / 100, Math.round((ev.position[1] + d[1]) * 100) / 100]);
          D.tip = () => { const s2 = evalProp(D.L, 'size', S.t); return `${fmtNum(s2[0], 1)} × ${fmtNum(s2[1], 1)} px`; };
          UI.live(); return;
        }
        const ns = [Math.round(ev.scale[0] * fx * 10) / 10, Math.round(ev.scale[1] * fy * 10) / 10];
        const ev1 = Object.assign({}, ev, { scale: ns }), M1 = layerWorld(D.L, S.t, ev1), w0 = D.world0.transformPoint(new DOMPoint(o[0], o[1])), w1 = M1.transformPoint(new DOMPoint(o[0], o[1]));
        const d = this.toParentDelta(D.L, [w0.x - w1.x, w0.y - w1.y]);
        setValue(D.L, 'scale', ns);
        if (Math.hypot(d[0], d[1]) > 1e-4 || isAnimated(D.L, 'position') || evalProp(D.L, 'position', S.t)[0] !== ev.position[0]) setValue(D.L, 'position', [Math.round((ev.position[0] + d[0]) * 100) / 100, Math.round((ev.position[1] + d[1]) * 100) / 100]);
        D.tip = () => { const s = evalProp(D.L, 'scale', S.t); return `${fmtNum(s[0], 1)}% × ${fmtNum(s[1], 1)}%`; };
      }
      UI.live(); return;
    }
    if (D.type === 'penHandle') {
      const q = this.toLocal(D.L, p.c), path = deep(evalProp(D.L, 'path', S.t)), v = path[D.si].p[D.vi];
      const dx = q[0] - v[0], dy = q[1] - v[1]; if (Math.hypot(dx, dy) * S.zoom < 3) return;
      // Dragging sets the handles (Alt: a cusp). On the first node again, it shapes the curve that closes the path.
      if (D.closing) { v[2] = -dx; v[3] = -dy; if (!e.altKey) { v[4] = dx; v[5] = dy; } }
      else { v[4] = dx; v[5] = dy; if (!e.altKey) { v[2] = -dx; v[3] = -dy; } }
      setValue(D.L, 'path', path, { static: true }); UI.live(); return;
    }
    if (D.type === 'shape') { D.last = { c: p.c, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey }; this.shapeDrag(D); return; }
    if (Nodes.move(e, p, D)) return;
  },
  up(e) {
    const D = this.drag; this.drag = null; this.c.style.cursor = ''; Snap.clear();
    if (!D) return;
    if (D.tool) { Tools[D.tool].up(e, this.mouse || this.evt(e), D); UI.live(); this.request(); return; }
    if (D.type === 'guide') { Guides.up(D); return; }
    if (D.type === 'move' && D.moved) commit('Move');
    else if (D.type === 'move' && D.toggle) this.rotKey = this.rotating() ? '' : this.selKey();
    else if (D.type === 'scale') commit('Scale');
    else if (D.type === 'rotate') commit('Rotate');
    else if (D.type === 'shapeHandle') commit(D.h.label);
    else if (D.type === 'corner') cornerRelease(D.cd);
    else if (D.type === 'textwidth') releaseTextWidth(D.wd);
    else if (D.type === 'textbox') {
      const { c0, c1, boxed } = D;
      if (boxed) this.makeText([(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2], { w: Math.abs(c1[0] - c0[0]), h: Math.abs(c1[1] - c0[1]) });
      else this.makeText(c0, null);
    }
    else if (D.type === 'arc') releaseArcKnot(D.ad);
    else if (D.type === 'grotate') commit('Rotate'); else if (D.type === 'gscale') commit('Scale');
    else if (D.type === 'lmarquee') {
      const r = D.r; if (r && r.w > 3 && r.h > 3) {
        const ids = P.layers.filter(L => effVisible(L) && !effLocked(L) && L.type !== 'null' && effAlive(L, S.t)).filter(L => { const q = this.layerScreenQuad(L, evalLayer(L, S.t)), xs = q.map(p => p[0]), ys = q.map(p => p[1]); return Math.max(...xs) >= r.x && Math.min(...xs) <= r.x + r.w && Math.max(...ys) >= r.y && Math.min(...ys) <= r.y + r.h; }).map(L => L.id);
        if (ids.length) selectMany(ids, D.add);
      }
    }
    else if (D.type === 'penHandle') {
      if (D.closing) { this.finishPen(); toast('Path closed — filled'); }
      else commit('Pen node');
    }
    else if (D.type === 'shape') {
      if (D.rect && Math.max(D.rect.w, D.rect.h) * S.zoom > 3) this.createShape(D.rect, D.c0, S.shapeKind, D.extra);
      else { const kind = S.shapeKind; askShapeSize(kind, (r, extra) => { this.createShape(r, D.c0, kind, extra); UI.live(); this.request(); }, [Math.round(D.c0[0]), Math.round(D.c0[1])]); }
    }
    else Nodes.up(e, D);
    UI.live(); this.request();
  },
  dbl(e) {
    if (ModelGizmo.busy()) return;
    const p = this.evt(e);
    // A double-click on a corner widget or knot is theirs (the Corners window opens on the second press).
    if (hitWidget(this.widgets(), p.sx, p.sy)) return;
    const kl = this.knotLayer(); if (kl && hitArcKnot(kl, p.sx, p.sy)) return;
    if (S.tool === 'select') {
      const leaf = hitLayer(p.c, S.t, this.hitCtx), cur = selLayer();
      // double-click goes one level into a group
      if (leaf && cur && isGroup(cur) && ancestorsOf(leaf).includes(cur)) { const nx = stepInto(cur, leaf); if (nx) { selectLayer(nx.id); toast(isGroup(nx) ? `Inside “${cur.name}” — double-click again to go deeper` : `Selected “${nx.name}” inside “${cur.name}”`); return; } }
      if (leaf && ancestorsOf(leaf).length && !isSel(leaf.id)) { const top = selectTarget(leaf); if (isGroup(top)) { const nx = stepInto(top, leaf); if (nx) { selectLayer(nx.id); return; } } }
      const hit = leaf || cur;
      if (!hit || isGroup(hit)) return;
      selectLayer(hit.id);
      if (hit.type === 'text') { TextEdit.start(hit); return; }
      enterNodeEdit(hit);
      return;
    }
    if (S.tool === 'node') Nodes.dbl(e, p);
    if (Tools[S.tool] && Tools[S.tool].dbl) Tools[S.tool].dbl(e, p);
  },
  ctxMenu(e) {
    e.preventDefault();
    if (S.pen) return;
    const p = this.evt(e), hit = hitLayer(p.c, S.t, this.hitCtx);
    // Right-clicking one of several selected layers keeps them all selected (for Mask and the like).
    if (hit && !isSel(hit.id)) selectLayer(hit.id);
    const L = selLayer();
    Menu.context(L ? ['node.edit', 'layer.toPath', 'text.outline', '-', 'layer.dup', 'layer.del', '-', 'layer.up', 'layer.down', '-', MASK_MENU, FOLLOW_MENU, 'layer.mblur', '-', SAVE_MENU, ...(L.lib ? ['lib.unlink'] : []), '-', 'layer.center', 'layer.centerComp', '-', 'view.fit'] : ['new.star', 'new.rect', 'new.ellipse', 'new.text', 'new.image', 'new.null', '-', 'file.import', '-', 'view.fit'], e);
  },
  /* ---------- tools ---------- */
  /* the shape being dragged (VectorForge: Ctrl = square / circle, Shift = from the center, Alt = no snapping;
     polygons, stars, bursts and spirals are drawn from their center, Ctrl snaps the angle) */
  shapeDrag(D) {
    const kind = S.shapeKind, m = D.last; if (!m) return;
    const c1 = m.alt ? m.c : Snap.point(m.c, {}), cx0 = D.c0[0], cy0 = D.c0[1];
    if (RADIAL_KINDS.includes(kind)) {
      const R = Math.hypot(c1[0] - cx0, c1[1] - cy0);
      let rot = R < 1e-6 ? 0 : Math.atan2(c1[1] - cy0, c1[0] - cx0) * 180 / Math.PI + 90;
      if (m.ctrl || m.shift) rot = Math.round(rot / 15) * 15;
      if (rot > 180) rot -= 360;
      const points = pointsFor(kind);
      D.rect = { x: cx0 - R, y: cy0 - R, w: 2 * R, h: 2 * R }; D.extra = { rot: Math.round(rot * 10) / 10, points };
      D.tip = () => `r ${Math.round(R)} · ${Math.round(rot)}°` + (points ? ` · ${points} ${kind === 'star' ? 'points' : 'sides'} (↑ ↓)` : '');
    } else {
      let w = c1[0] - cx0, hh = c1[1] - cy0, x0 = cx0, y0 = cy0;
      if (m.ctrl) {
        // Ctrl keeps the shape's natural proportions (a square for rectangles and ellipses).
        const a = BOX_SHAPES[kind] ? boxAspect(kind) : 1, mx = Math.max(Math.abs(w) / a, Math.abs(hh));
        w = Math.sign(w || 1) * mx * a; hh = Math.sign(hh || 1) * mx;
      }
      if (m.shift) { x0 -= w; y0 -= hh; w *= 2; hh *= 2; }
      D.rect = { x: Math.min(x0, x0 + w), y: Math.min(y0, y0 + hh), w: Math.abs(w), h: Math.abs(hh) }; D.extra = {};
      D.tip = () => `${Math.round(D.rect.w)} × ${Math.round(D.rect.h)}`;
    }
    this.request();
  },
  createShape(r, c0, kind = S.shapeKind, extra: any = {}) {
    if (!r) r = { x: c0[0] - 50, y: c0[1] - 50, w: 100, h: 100 };
    addLayer(this.shapeFromRect(r, kind, extra)); commit('New ' + SHAPE_KINDS[kind].toLowerCase());
  },
  shapeFromRect(r, kind = S.shapeKind, extra: any = {}) {
    const L = newLayer('shape', { kind, name: SHAPE_KINDS[kind] + ' ' + (P.layers.filter(l => l.kind === kind).length + 1) });
    setStatic(L, 'position', [Math.round(r.x + r.w / 2), Math.round(r.y + r.h / 2)]);
    const R = Math.round(Math.max(r.w, r.h) / 2);
    if (kind === 'rect' || kind === 'ellipse' || BOX_SHAPES[kind]) setStatic(L, 'size', [Math.round(r.w), Math.round(r.h)]);
    // Corners the recipe rounds by default (a speech bubble's), sized to the shape.
    const rd = BOX_SHAPES[kind]?.params.find((p) => p.key === 'round')?.def;
    if (rd) setStatic(L, 'radius', Math.round(Math.min(r.w, r.h) * rd / 100));
    if (kind === 'polygon') setStatic(L, 'outer', R);
    if (kind === 'star') { setStatic(L, 'outer', R); setStatic(L, 'inner', Math.round(R * 0.5)); }
    if (kind === 'wave') { const amp = Math.max(2, Math.round(r.h * 0.08)); setStatic(L, 'width', Math.round(r.w)); setStatic(L, 'depth', Math.max(1, Math.round(r.h - amp))); setStatic(L, 'position', [Math.round(r.x + r.w / 2), Math.round(r.y + amp)]); setStatic(L, 'amplitude', amp); setStatic(L, 'wavelength', Math.max(10, Math.round(r.w / 3))); }
    if (kind === 'burst') { setStatic(L, 'outer', R); setStatic(L, 'inner', Math.round(R * 0.3)); }
    setStatic(L, 'fill', solid('#ffffff'));
    if (extra.points && (kind === 'polygon' || kind === 'star')) setStatic(L, 'points', extra.points);
    if (extra.rot) setStatic(L, 'rotation', extra.rot);
    if (kind === 'spiral') { setStatic(L, 'outer', R); setStatic(L, 'inner', 0); setStatic(L, 'fill', deep(NONE)); setStatic(L, 'stroke', solid('#ffffff')); setStatic(L, 'strokeWidth', Math.max(2, Math.round(R / 14))); }
    return L;
  },
  /**
   * The Type tool, as in VectorForge: click for point text (lines break where you press Enter), drag for a text box
   * (lines also wrap at its width), click a text to edit it. New text says “Sample Text”, selected, so typing
   * replaces it. `forceNew` (Layer › New › Text) puts one in the middle of the composition.
   */
  textDown(p, forceNew?: boolean) {
    if (forceNew) { this.makeText(p.c, null, true); return; }
    const hit = hitLayer(p.c, S.t, this.hitCtx);
    if (hit && hit.type === 'text') { selectLayer(hit.id); TextEdit.start(hit); return; }
    const c0 = Snap.point(p.c, {});
    this.drag = { type: 'textbox', c0, c1: c0, sx: p.sx, sy: p.sy, boxed: false, tip: () => this.drag?.boxed ? `${fmtNum(Math.abs(this.drag.c1[0] - c0[0]), 0)} wide` : '' };
  },
  makeText(c: number[], box: { w: number; h: number } | null, centered = false) {
    const size = Math.max(8, Math.round(Math.min(P.w, P.h) / 8));
    // Point text starts at the click (VectorForge); Layer › New › Text is centered.
    const L = newLayer('text', { name: 'Text', text: SAMPLE_TEXT, font: 'system-ui, sans-serif', weight: 700, align: box || !centered ? 'left' : 'center', flow: 'down' });
    if (box) { L.boxWidth = Math.round(Math.max(size, box.w)); L.boxHeight = Math.round(Math.max(size * 1.2, box.h)); }
    setStatic(L, 'position', [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100]); setStatic(L, 'fill', solid('#ffffff'));
    setStatic(L, 'fontSize', size);
    addLayer(L); TextEdit.start(L, true);
  },
  /**
   * The pen's overlay, as in VectorForge: the path's outline, every node as a square (the first in the theme color),
   * handle lines, and a dashed preview of the next segment from the last node to the pointer. Near the first node it
   * lights up red: a click closes the path.
   */
  drawPen(x: CanvasRenderingContext2D, acc: string) {
    const PL = S.pen && layerById(S.pen.lid); if (!PL) return;
    const ev = evalLayer(PL, S.t), sub = ev.path[S.pen.si], T = this.T(layerWorld(PL, S.t, ev));
    if (!sub || !sub.p.length) return;
    const P = sub.p, near = !this.drag && this.mouse?.closing;
    x.save(); x.lineWidth = 1; x.strokeStyle = acc;
    x.beginPath(); const s0 = T(P[0][0], P[0][1]); x.moveTo(s0[0], s0[1]);
    for (let i = 0; i < P.length - 1; i++) { const a = P[i], b = P[i + 1], c1 = T(a[0] + a[4], a[1] + a[5]), c2 = T(b[0] + b[2], b[1] + b[3]), e = T(b[0], b[1]); x.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], e[0], e[1]); }
    x.stroke();
    if (this.mouse && !this.drag) {
      const lv = P[P.length - 1], a = T(lv[0], lv[1]), c1 = T(lv[0] + lv[4], lv[1] + lv[5]);
      const h = near ? s0 : this.mouse.snapped || [this.mouse.sx, this.mouse.sy];
      x.setLineDash([4, 3]); x.beginPath(); x.moveTo(a[0], a[1]); x.bezierCurveTo(c1[0], c1[1], h[0], h[1], h[0], h[1]); x.stroke(); x.setLineDash([]);
    }
    P.forEach((v, i) => {
      const p = T(v[0], v[1]);
      if (v[2] || v[3] || v[4] || v[5]) for (const [hx, hy] of [[v[2], v[3]], [v[4], v[5]]]) {
        if (!hx && !hy) continue; const q = T(v[0] + hx, v[1] + hy);
        x.strokeStyle = acc; x.lineWidth = 1; x.beginPath(); x.moveTo(p[0], p[1]); x.lineTo(q[0], q[1]); x.stroke();
        x.beginPath(); x.arc(q[0], q[1], 3, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill(); x.stroke();
      }
      const big = i === 0 && near, r = big ? 5.5 : 3.5;
      x.fillStyle = big ? '#ff4f5e' : i === 0 ? acc : '#fff'; x.strokeStyle = big ? '#fff' : acc; x.lineWidth = 1;
      x.fillRect(p[0] - r, p[1] - r, 2 * r, 2 * r); x.strokeRect(p[0] - r, p[1] - r, 2 * r, 2 * r);
    });
    if (near) Snap.pill(x, s0[0] + 70, s0[1] + 18, 'Click to close the path', 'rgba(30,30,30,.9)');
    x.restore();
  },
  penExclude() { const s = new Set(); if (S.pen) { const L = layerById(S.pen.lid); if (L) { const sub = evalProp(L, 'path', S.t)[S.pen.si]; if (sub) s.add(L.id + ':' + S.pen.si + ':' + (sub.p.length - 1)); } } return s; },
  penCloseHit(p) {
    if (!S.pen) return false; const L = layerById(S.pen.lid); if (!L) return false;
    const ev = evalLayer(L, S.t), sub = ev.path[S.pen.si]; if (!sub || sub.p.length < 2) return false;
    const f = this.T(layerWorld(L, S.t, ev))(sub.p[0][0], sub.p[0][1]); return Math.hypot(f[0] - p.sx, f[1] - p.sy) < 10;
  },
  penDown(e, p) {
    if (S.pen) {
      const L = layerById(S.pen.lid); if (!L) { S.pen = null; return; }
      const path = deep(evalProp(L, 'path', S.t)), sub = path[S.pen.si];
      if (this.penCloseHit(p)) { sub.c = true; setValue(L, 'path', path, { static: true }); this.drag = { type: 'penHandle', L, si: S.pen.si, vi: 0, closing: true }; UI.live(); return; }
      const c = this.penPoint(p, e);
      const q = this.toLocal(L, c); sub.p.push(V(q[0], q[1])); setValue(L, 'path', path, { static: true });
      this.drag = { type: 'penHandle', L, si: S.pen.si, vi: sub.p.length - 1 }; UI.live(); return;
    }
    const L = selLayer();
    if (L && L.type === 'path') {
      const ev = evalLayer(L, S.t), subs = ev.path, T = this.T(layerWorld(L, S.t, ev));
      for (let si = 0; si < subs.length; si++) {
        const s = subs[si]; if (s.c || !s.p.length) continue;
        for (const end of [0, s.p.length - 1]) { const v = s.p[end], sp = T(v[0], v[1]); if (Math.hypot(sp[0] - p.sx, sp[1] - p.sy) < 9) { if (end === 0 && s.p.length > 1) reverseSubAll(L, si); S.pen = { lid: L.id, si }; toast('Continuing path'); this.request(); return; } }
      }
      if (e.shiftKey) { const path = deep(evalProp(L, 'path', S.t)), q = this.toLocal(L, Snap.point(p.c, e)); path.push({ c: false, p: [V(q[0], q[1])] }); setValue(L, 'path', path, { static: true }); S.pen = { lid: L.id, si: path.length - 1 }; this.drag = { type: 'penHandle', L, si: S.pen.si, vi: 0 }; UI.live(); return; }
    }
    const c = Snap.point(p.c, e);
    const NL = newLayer('path', { name: 'Path ' + (P.layers.filter(l => l.type === 'path').length + 1) });
    setStatic(NL, 'path', [{ c: false, p: [V(c[0], c[1])] }]);
    setStatic(NL, 'fill', solid('#ffffff')); setStatic(NL, 'stroke', solid('#ffffff')); setStatic(NL, 'strokeWidth', 2);
    addLayer(NL); S.pen = { lid: NL.id, si: 0 };
    this.drag = { type: 'penHandle', L: NL, si: 0, vi: 0 }; UI.live(); UI.status();
  },
  /** Where the next pen node goes: snapped; Shift or Ctrl holds it to 45° from the last node. */
  penPoint(p, e) {
    const L = S.pen && layerById(S.pen.lid);
    const sub = L && evalProp(L, 'path', S.t)[S.pen.si];
    if (!(e.shiftKey || e.ctrlKey || e.metaKey) || !sub || !sub.p.length) {
      // Construction guides run from the node the next one leaves from.
      const n = sub?.p[sub.p.length - 1], f = n && layerWorld(L, S.t).transformPoint(new DOMPoint(n[0], n[1]));
      return Snap.point(p.c, e, { exclude: this.penExclude(), from: f ? [f.x, f.y] : null });
    }
    const last = sub.p[sub.p.length - 1], a = layerWorld(L, S.t).transformPoint(new DOMPoint(last[0], last[1]));
    const len = Math.hypot(p.c[0] - a.x, p.c[1] - a.y), ang = Math.round(Math.atan2(p.c[1] - a.y, p.c[0] - a.x) / (Math.PI / 4)) * Math.PI / 4;
    return [a.x + Math.cos(ang) * len, a.y + Math.sin(ang) * len];
  },
  penBackspace() {
    if (!S.pen) return false; const L = layerById(S.pen.lid); if (!L) return false;
    const path = deep(evalProp(L, 'path', S.t)), sub = path[S.pen.si]; if (!sub) return false;
    sub.p.pop(); if (!sub.p.length) { path.splice(S.pen.si, 1); setValue(L, 'path', path, { static: true }); S.pen = null; if (!path.length) { removeLayer(L.id); UI.refreshAll(); } commit('Pen'); return true; }
    setValue(L, 'path', path, { static: true }); UI.live(); return true;
  },
  finishPen() {
    const pen = S.pen; S.pen = null; if (!pen) return;
    const L = layerById(pen.lid); if (!L) return;
    const p = getProp(L, 'path');
    const fix = v => v.filter(s => s.p.length >= 2);
    if (p.k) p.k.forEach(k => k.v = fix(k.v)); p.v = fix(p.v);
    const cur = evalProp(L, 'path', S.t);
    if (!cur.length) { removeLayer(L.id); commit('Pen'); UI.refreshAll(); return; }
    if (!isAnimated(L, 'path') && !isAnimated(L, 'position') && !isAnimated(L, 'anchor') && L.props.position.v[0] === 0 && L.props.position.v[1] === 0 && !L.parent) {
      const c = centerPath(p.v); L.props.position.v = [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100];
    }
    commit('Pen'); UI.refreshAll();
  },
};
