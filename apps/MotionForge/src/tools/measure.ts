import { Keys } from '../app/keymap';
import { P } from '@forge/motion/core/model/project';
import { fmtNum } from '@forge/motion/core/util';
import { S, isSel, layerById, selLayers } from '../state/app-state';
import { Snap, worldBox } from '../view/snap';
import { View } from '../view/viewport';


/* ---- Alt: measure distances from the selection to the hovered object (or the page) ---- */
export const Measure = {
  draw(x) {
    if (!Keys.alt || View.drag || S.tool !== 'select' || S.mode !== 'animate' || !selLayers().length || !View.mouse) return;
    const g = View.groupBox(); if (!g) return; const s = { x0: g.x, y0: g.y, x1: g.x + g.w, y1: g.y + g.h };
    const hv = View.hover && !isSel(View.hover) ? layerById(View.hover) : null; const t = hv ? worldBox(hv) : { x0: 0, y0: 0, x1: P.w, y1: P.h };
    const C = (a, b) => View.c2s(a, b), red = '#ff5a36';
    x.save(); x.strokeStyle = red; x.lineWidth = 1;
    if (hv) { const a = C(t.x0, t.y0), b = C(t.x1, t.y1); x.setLineDash([3, 3]); x.strokeRect(a[0] + .5, a[1] + .5, b[0] - a[0], b[1] - a[1]); x.setLineDash([]); }
    const a = C(s.x0, s.y0), b = C(s.x1, s.y1); x.strokeRect(a[0] + .5, a[1] + .5, b[0] - a[0], b[1] - a[1]);
    const seg = (p0, p1, val, vert?: any) => { if (Math.abs(val) < 0.05) return; const q0 = C(p0[0], p0[1]), q1 = C(p1[0], p1[1]); x.beginPath(); x.moveTo(q0[0], q0[1]); x.lineTo(q1[0], q1[1]); if (vert) { x.moveTo(q0[0] - 3, q0[1]); x.lineTo(q0[0] + 3, q0[1]); x.moveTo(q1[0] - 3, q1[1]); x.lineTo(q1[0] + 3, q1[1]); } else { x.moveTo(q0[0], q0[1] - 3); x.lineTo(q0[0], q0[1] + 3); x.moveTo(q1[0], q1[1] - 3); x.lineTo(q1[0], q1[1] + 3); } x.stroke(); Snap.pill(x, (q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2, fmtNum(Math.abs(val), Math.abs(val) < 10 ? 1 : 0), red); };
    const cx0 = (s.x0 + s.x1) / 2, cy0 = (s.y0 + s.y1) / 2;
    const inside = s.x0 >= t.x0 - 1e-6 && s.x1 <= t.x1 + 1e-6 && s.y0 >= t.y0 - 1e-6 && s.y1 <= t.y1 + 1e-6;
    if (inside) { seg([t.x0, cy0], [s.x0, cy0], s.x0 - t.x0); seg([s.x1, cy0], [t.x1, cy0], t.x1 - s.x1); seg([cx0, t.y0], [cx0, s.y0], s.y0 - t.y0, true); seg([cx0, s.y1], [cx0, t.y1], t.y1 - s.y1, true); }
    else {
      const ym = Math.max(s.y0, t.y0) < Math.min(s.y1, t.y1) ? (Math.max(s.y0, t.y0) + Math.min(s.y1, t.y1)) / 2 : cy0, xm = Math.max(s.x0, t.x0) < Math.min(s.x1, t.x1) ? (Math.max(s.x0, t.x0) + Math.min(s.x1, t.x1)) / 2 : cx0;
      if (t.x0 >= s.x1) seg([s.x1, ym], [t.x0, ym], t.x0 - s.x1); else if (t.x1 <= s.x0) seg([t.x1, ym], [s.x0, ym], s.x0 - t.x1);
      if (t.y0 >= s.y1) seg([xm, s.y1], [xm, t.y0], t.y0 - s.y1, true); else if (t.y1 <= s.y0) seg([xm, t.y1], [xm, s.y0], s.y0 - t.y1, true);
      // dashed helper lines when the target is off to the side
      x.setLineDash([2, 3]); x.globalAlpha = .6;
      if (!(Math.max(s.y0, t.y0) < Math.min(s.y1, t.y1)) && (t.x0 >= s.x1 || t.x1 <= s.x0)) { const yy = C(0, ym)[1], tx = C(t.x0 >= s.x1 ? t.x0 : t.x1, 0)[0], ty = C(0, t.y0 > ym ? t.y0 : t.y1)[1]; x.beginPath(); x.moveTo(tx, yy); x.lineTo(tx, ty); x.stroke(); }
      x.setLineDash([]); x.globalAlpha = 1;
    }
    x.restore();
  },
};
