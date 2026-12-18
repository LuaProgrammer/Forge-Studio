import { runCmd } from '../app/commands';
import { commit } from '../core/history';
import { P } from '@forge/motion/core/model/project';
import { fmtNum } from '@forge/motion/core/util';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { Menu } from '../ui/components/menu';
import { accentA, cssVar } from '../ui/theme';
import { gridAxis } from '@forge/drawing/grid';
import { snapO } from './aids-settings';
import { shownGrid } from './grid';
import { Snap, worldBox } from './snap';
import { View } from './viewport';


/* ---- rulers & guides ---- */
export const RUL = 18;
export const Guides = {
  hover: null,
  on() { return Prefs.rulers !== false; },
  inRuler(p) { if (!this.on()) return null; if (p.sy < RUL && p.sx < RUL) return 'corner'; if (p.sy < RUL) return 'top'; if (p.sx < RUL) return 'left'; return null; },
  hit(p) { if (!this.on()) return null; const gs = P.guides || []; for (let i = gs.length - 1; i >= 0; i--) { const g = gs[i], s = View.c2s(g.v, g.v); if (g.a === 'x' ? Math.abs(s[0] - p.sx) < 4 : Math.abs(s[1] - p.sy) < 4) return i; } return null; },
  down(e, p) {
    const r = this.inRuler(p);
    if (r === 'corner') { Menu.context([{ label: 'Hide rulers', run: () => runCmd('view.rulers') }, { label: 'Delete all guides', enabled: () => (P.guides || []).length > 0, run: () => { P.guides = []; commit('Delete guides'); View.request(); } }], e); return true; }
    if (r) { P.guides = P.guides || []; const c = p.c, g = { a: r === 'top' ? 'y' : 'x', v: r === 'top' ? c[1] : c[0] }; P.guides.push(g); View.drag = { type: 'guide', i: P.guides.length - 1, isNew: true }; return true; }
    if (S.tool === 'select' || S.tool === 'node' || S.tool === 'anchor') { const i = this.hit(p); if (i != null && !(Prefs.lockGuides)) { View.drag = { type: 'guide', i }; return true; } }
    return false;
  },
  move(e, p, D) {
    const g = P.guides[D.i]; if (!g) return; const v0 = g.a === 'x' ? p.c[0] : p.c[1]; let v = v0;
    if (Snap.active(e)) { const th = Snap.th(), cands = [0, g.a === 'x' ? P.w / 2 : P.h / 2, g.a === 'x' ? P.w : P.h]; for (const l of P.layers) if (l.visible) { const b = worldBox(l); cands.push(...(g.a === 'x' ? [b.x0, b.cx, b.x1] : [b.y0, b.cy, b.y1])); } let bd = th; for (const c of cands) if (Math.abs(c - v0) < bd) { bd = Math.abs(c - v0); v = c; }
      const grid = snapO().grid ? shownGrid() : null;
      if (grid) { const c = gridAxis(grid, { x: p.c[0], y: p.c[1] }, g.a), d = Math.abs(c - v0); if (v === v0 ? snapO().gridAlways !== false || d <= th * 1.75 : d < bd) v = c; } }
    g.v = Math.round(v * 100) / 100; D.out = g.a === 'x' ? p.sx < RUL : p.sy < RUL; D.tip = () => D.out ? 'Release to delete the guide' : `${g.a === 'x' ? 'X' : 'Y'}: ${fmtNum(g.v, 1)} px`; View.request();
  },
  up(D) { if (D.out) { P.guides.splice(D.i, 1); commit('Delete guide'); } else commit(D.isNew ? 'Add guide' : 'Move guide'); View.request(); },
  draw(x) {
    if (!this.on()) return;
    const gs = P.guides || [];
    x.save(); x.lineWidth = 1;
    gs.forEach((g, i) => { const s = View.c2s(g.v, g.v), hi = View.drag && View.drag.type === 'guide' && View.drag.i === i || this.hover === i; x.strokeStyle = hi ? '#3df0ff' : 'rgba(61,200,255,.75)'; x.beginPath(); if (g.a === 'x') { const X = Math.round(s[0]) + .5; x.moveTo(X, 0); x.lineTo(X, View.vh); } else { const Y = Math.round(s[1]) + .5; x.moveTo(0, Y); x.lineTo(View.vw, Y); } x.stroke(); });
    x.restore();
  },
  drawRulers(x) {
    if (!this.on()) return;
    const W = View.vw, H = View.vh, bg = cssVar('panel') || '#2b2b2b', fg = cssVar('dim') || '#999', ln = cssVar('border') || '#111';
    x.save(); x.fillStyle = bg; x.fillRect(0, 0, W, RUL); x.fillRect(0, 0, RUL, H);
    x.fillStyle = ln; x.fillRect(0, RUL - 1, W, 1); x.fillRect(RUL - 1, 0, 1, H);
    const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]; const step = steps.find(s => s * S.zoom >= 50) || 5000, minor = step / (String(step)[0] === '2' && step % 25 ? 4 : 5);
    x.font = '9px system-ui'; x.fillStyle = fg; x.strokeStyle = fg; x.lineWidth = 1; x.textBaseline = 'top';
    // page extent highlight
    const a = View.c2s(0, 0), b = View.c2s(P.w, P.h); x.fillStyle = accentA(0.16); x.fillRect(Math.max(RUL, a[0]), 0, Math.max(0, Math.min(W, b[0]) - Math.max(RUL, a[0])), RUL - 1); x.fillRect(0, Math.max(RUL, a[1]), RUL - 1, Math.max(0, Math.min(H, b[1]) - Math.max(RUL, a[1]))); x.fillStyle = fg;
    x.beginPath();
    const c0 = View.s2c(RUL, RUL), c1 = View.s2c(W, H);
    for (let v = Math.floor(c0[0] / minor) * minor; v <= c1[0]; v += minor) { const X = Math.round(View.c2s(v, 0)[0]) + .5; if (X < RUL) continue; const big = Math.abs(v / step - Math.round(v / step)) < 1e-6; x.moveTo(X, big ? 2 : RUL - 5); x.lineTo(X, RUL - 1); if (big) x.fillText(String(Math.round(v)), X + 2, 2); }
    for (let v = Math.floor(c0[1] / minor) * minor; v <= c1[1]; v += minor) { const Y = Math.round(View.c2s(0, v)[1]) + .5; if (Y < RUL) continue; const big = Math.abs(v / step - Math.round(v / step)) < 1e-6; x.moveTo(big ? 2 : RUL - 5, Y); x.lineTo(RUL - 1, Y); if (big) { x.save(); x.translate(2, Y + 2); x.rotate(Math.PI / 2); x.fillText(String(Math.round(v)), 0, -9); x.restore(); } }
    x.stroke();
    // mouse position markers
    if (View.mouse) { x.strokeStyle = '#ff4fa3'; x.beginPath(); x.moveTo(Math.round(View.mouse.sx) + .5, 0); x.lineTo(Math.round(View.mouse.sx) + .5, RUL - 1); x.moveTo(0, Math.round(View.mouse.sy) + .5); x.lineTo(RUL - 1, Math.round(View.mouse.sy) + .5); x.stroke(); }
    x.fillStyle = bg; x.fillRect(0, 0, RUL - 1, RUL - 1); x.fillStyle = fg; x.font = '9px system-ui'; x.fillText('px', 3, 4);
    x.restore();
  },
};
