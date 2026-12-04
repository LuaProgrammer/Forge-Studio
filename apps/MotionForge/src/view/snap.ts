import { evalLayer } from '../core/model/interp';
import { P } from '../core/model/project';
import { fmtNum } from '../core/util';
import { hasHandles, isAncestor, layerBounds, layerWorld, shapeNodes, textLayout } from '../render/geometry';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { gridO, snapO } from './aids-settings';
import { Grid } from './grid';
import { View } from './viewport';


/* world-space axis-aligned box of a layer */
export function worldBox(L, t = S.t) {
  const ev = evalLayer(L, t), m = layerWorld(L, t, ev), b = layerBounds(L, ev); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) { const q = m.transformPoint(new DOMPoint(px, py)); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ev, m };
}
export const boxPts = (b, o) => { const pts: any[] = []; if (o.bbCorners) pts.push([b.x0, b.y0, 'corner'], [b.x1, b.y0, 'corner'], [b.x1, b.y1, 'corner'], [b.x0, b.y1, 'corner']); if (o.bbMids) pts.push([b.cx, b.y0, 'edge midpoint'], [b.x1, b.cy, 'edge midpoint'], [b.cx, b.y1, 'edge midpoint'], [b.x0, b.cy, 'edge midpoint']); if (o.bbCenters) pts.push([b.cx, b.cy, 'center']); return pts; };
export const Snap = {
  ind: null, cache: null,
  clear() { this.ind = null; this.cache = null; },
  active(e) { return Prefs.snap && !(snapO().ctrlBypass && e && (e.ctrlKey || e.metaKey)); },
  th() { return (snapO().dist || 8) / S.zoom; },
  /* everything that can be snapped TO, minus the layers in `skip` */
  targets(skip = new Set(), opts: any = {}) {
    const o = snapO(), T = { xs: [], ys: [], pts: [], boxes: [] };
    if (o.page) { T.xs.push({ v: 0, k: 'page edge' }, { v: P.w, k: 'page edge' }); T.ys.push({ v: 0, k: 'page edge' }, { v: P.h, k: 'page edge' }); T.pts.push([0, 0, 'page corner'], [P.w, 0, 'page corner'], [P.w, P.h, 'page corner'], [0, P.h, 'page corner']); }
    if (o.pageCenter) { T.xs.push({ v: P.w / 2, k: 'page center' }); T.ys.push({ v: P.h / 2, k: 'page center' }); T.pts.push([P.w / 2, P.h / 2, 'page center']); }
    if (o.guides && Prefs.rulers !== false) for (const g of P.guides || []) (g.a === 'x' ? T.xs : T.ys).push({ v: g.v, k: 'guide' });
    for (const L of P.layers) {
      if (!L.visible || skip.has(L.id)) continue;
      const b = worldBox(L);
      if (o.bbox && L.type !== 'null') { T.boxes.push(b); if (o.align) { if (o.bbEdges) { T.xs.push({ v: b.x0, k: 'edge', b }, { v: b.x1, k: 'edge', b }); T.ys.push({ v: b.y0, k: 'edge', b }, { v: b.y1, k: 'edge', b }); } if (o.bbCenters) { T.xs.push({ v: b.cx, k: 'center', b }); T.ys.push({ v: b.cy, k: 'center', b }); } } for (const q of boxPts(b, o)) T.pts.push(q); }
      if (o.nodes && (L.type === 'path' || L.type === 'shape') && opts.noNodesOf !== L.id) {
        const subs = L.type === 'path' ? b.ev.path : shapeNodes(L, b.ev);
        subs.forEach((sub, si) => sub.p.forEach((v, vi) => {
          if (opts.exclude && opts.exclude.has(L.id + ':' + si + ':' + vi)) return;
          const smooth = hasHandles(v); if (smooth ? !o.nodeSmooth : !o.nodeCusp) return;
          const q = b.m.transformPoint(new DOMPoint(v[0], v[1])); T.pts.push([q.x, q.y, smooth ? 'smooth node' : 'cusp node']);
          if (o.lineMids) { const w = sub.p[(vi + 1) % sub.p.length]; if ((vi < sub.p.length - 1 || sub.c) && !hasHandles(w) && !smooth) { const q2 = b.m.transformPoint(new DOMPoint((v[0] + w[0]) / 2, (v[1] + w[1]) / 2)); T.pts.push([q2.x, q2.y, 'line midpoint']); } }
        }));
      }
      if (o.other && o.anchors && !(opts.exclude && opts.exclude.has(L.id + ':anchor'))) { const a = b.m.transformPoint(new DOMPoint(b.ev.anchor[0], b.ev.anchor[1])); T.pts.push([a.x, a.y, 'anchor (rotation center)']); }
      if (o.other && o.textBase && L.type === 'text') { const tl = textLayout(L, b.ev); tl.lines.forEach((s, i) => { const q = b.m.transformPoint(new DOMPoint(tl.x, tl.y + tl.lh * (i + 0.85))); T.pts.push([q.x, q.y, 'text baseline']); }); }
    }
    return T;
  },
  gridOn() { return Prefs.grid && snapO().grid && gridO().snap !== false; },
  /* snap a single point (pen, nodes, handles, drawing) */
  point(c, e, opts: any = {}) {
    this.ind = null; if (!this.active(e)) return c;
    const th = this.th(), T = this.targets(opts.skip || new Set(), opts);
    let best: any = null, bd = th;
    for (const q of T.pts) { const d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd) { bd = d; best = q; } }
    if (this.gridOn() && Grid.isLattice()) { const q = Grid.pointNear(c); if (q) { const d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd) { bd = d; best = [q[0], q[1], 'grid point']; } } }
    if (best) { this.ind = { pt: [best[0], best[1]], label: best[2] }; return [best[0], best[1]]; }
    const ax = (arr, v, axis) => { let b2: any = null, d2 = th; for (const t of arr) { const d = Math.abs(t.v - v); if (d < d2) { d2 = d; b2 = t; } } if (this.gridOn()) { const gv = Grid.axisNear(v, axis); if (gv != null && Math.abs(gv - v) < d2) { d2 = Math.abs(gv - v); b2 = { v: gv, k: 'grid' }; } } return b2; };
    let sx = ax(T.xs, c[0], 0), sy = ax(T.ys, c[1], 1);
    if (this.gridOn() && gridO().always && !opts.noAlways) {
      if (Grid.isLattice()) { const q = Grid.pointNear(c); if (q) { this.ind = { pt: q, label: 'grid point', soft: true }; return q; } }
      else if (!Grid.fixedLines()) { if (!sx) { const gv = Grid.axisNear(c[0], 0); if (gv != null) sx = { v: gv, k: 'grid' }; } if (!sy) { const gv = Grid.axisNear(c[1], 1); if (gv != null) sy = { v: gv, k: 'grid' }; } if (sx && sy && sx.k === 'grid' && sy.k === 'grid') { this.ind = { pt: [sx.v, sy.v], label: 'grid', soft: true }; return [sx.v, sy.v]; } }
    }
    if (sx || sy) this.ind = { x: sx && sx.v, y: sy && sy.v, label: [sx && sx.k, sy && sy.k].filter(Boolean).join(' · ') };
    return [sx ? sx.v : c[0], sy ? sy.v : c[1]];
  },
  /* snap a moving selection: box0 = its world box at drag start, extra = source points (anchor, nodes); returns adjusted delta */
  move(D, dx, dy, e, lock) {
    this.ind = null; if (!this.active(e)) return [dx, dy];
    const o = snapO(), th = this.th();
    if (!D.snapT) { const skip = new Set(); for (const it of D.items) { skip.add(it.L.id); for (const l of P.layers) if (isAncestor(it.L, l)) skip.add(l.id); } D.snapSkip = skip; D.snapT = this.targets(skip); const bs = D.items.map(it => worldBox(it.L)); D.box0 = { x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1)) }; D.box0.cx = (D.box0.x0 + D.box0.x1) / 2; D.box0.cy = (D.box0.y0 + D.box0.y1) / 2;
      D.srcPts = o.bbox ? boxPts(D.box0, o) : []; if (o.other && o.anchors) D.srcPts.push([D.anchor0[0], D.anchor0[1], 'anchor']);
      if (o.nodes && D.items.length === 1) { const L = D.items[0].L; if (L.type === 'path' || L.type === 'shape') { const b = worldBox(L), subs = L.type === 'path' ? b.ev.path : shapeNodes(L, b.ev); let n = 0; for (const sub of subs) for (const v of sub.p) { if (n++ > 300) break; const q = b.m.transformPoint(new DOMPoint(v[0], v[1])); D.srcPts.push([q.x, q.y, 'node']); } } } }
    const T = D.snapT, B = D.box0;
    // 1) point to point
    if (!lock) {
      let best: any = null, bd = th;
      for (const s of D.srcPts) { const sx = s[0] + dx, sy = s[1] + dy; for (const q of T.pts) { const d = Math.hypot(q[0] - sx, q[1] - sy); if (d < bd) { bd = d; best = [q[0] - s[0], q[1] - s[1], q, s]; } } if (this.gridOn() && Grid.isLattice()) { const q = Grid.pointNear([sx, sy]); if (q) { const d = Math.hypot(q[0] - sx, q[1] - sy); if (d < bd) { bd = d; best = [q[0] - s[0], q[1] - s[1], [q[0], q[1], 'grid point'], s]; } } } }
      if (best && bd < th * 0.75) { this.ind = { pt: [best[2][0], best[2][1]], label: `${best[3][2]} → ${best[2][2]}` }; return [best[0], best[1]]; }
    }
    // 2) per axis: edges / centers to lines
    const srcX: any[] = [], srcY: any[] = []; if (o.bbox) { if (o.bbEdges || o.bbCorners) { srcX.push([B.x0, 'edge'], [B.x1, 'edge']); srcY.push([B.y0, 'edge'], [B.y1, 'edge']); } if (o.bbCenters || o.bbMids) { srcX.push([B.cx, 'center']); srcY.push([B.cy, 'center']); } }
    if (o.other && o.anchors) { srcX.push([D.anchor0[0], 'anchor']); srcY.push([D.anchor0[1], 'anchor']); }
    const axis = (src, lines, d0, ai) => { let best: any = null, bd = th; for (const [sv, sk] of src) { const v = sv + d0; for (const t of lines) { const d = Math.abs(t.v - v); if (d < bd - 1e-9) { bd = d; best = { d: t.v - sv, t, sk }; } } if (this.gridOn()) { const gv = Grid.axisNear(v, ai); if (gv != null && Math.abs(gv - v) < bd) { bd = Math.abs(gv - v); best = { d: gv - sv, t: { v: gv, k: 'grid' }, sk }; } } } return best; };
    let ax = lock === 'y' ? null : axis(srcX, T.xs, dx, 0), ay = lock === 'x' ? null : axis(srcY, T.ys, dy, 1);
    // 3) equal spacing
    let gx: any = null, gy: any = null;
    if (o.sameDist && o.bbox) {
      const nb = { x0: B.x0 + dx, x1: B.x1 + dx, y0: B.y0 + dy, y1: B.y1 + dy };
      if (lock !== 'y') { gx = this.spacing(T.boxes, nb, 0, th); if (gx) gx.d = dx + gx.rel; } if (lock !== 'x') { gy = this.spacing(T.boxes, nb, 1, th); if (gy) gy.d = dy + gy.rel; }
      if (gx && (!ax || Math.abs(gx.d - dx) < Math.abs(ax.d - dx))) ax = null; else gx = null;
      if (gy && (!ay || Math.abs(gy.d - dy) < Math.abs(ay.d - dy))) ay = null; else gy = null;
    }
    const rdx = gx ? gx.d : ax ? ax.d : dx, rdy = gy ? gy.d : ay ? ay.d : dy;
    if (ax || ay || gx || gy) {
      const nb = { x0: B.x0 + rdx, x1: B.x1 + rdx, y0: B.y0 + rdy, y1: B.y1 + rdy };
      this.ind = { x: ax && ax.t.v, y: ay && ay.t.v, xb: ax && ax.t.b, yb: ay && ay.t.b, box: nb, gaps: [...(gx ? gx.gaps : []), ...(gy ? gy.gaps : [])], label: [ax && `${ax.sk} → ${ax.t.k}`, ay && `${ay.sk} → ${ay.t.k}`, (gx || gy) && 'equal spacing'].filter(Boolean).join(' · ') };
    }
    return [rdx, rdy];
  },
  /* equal-gap snapping along one axis among boxes that overlap the moving box on the other axis */
  spacing(boxes, nb, ai, th) {
    const a0 = ai ? 'y0' : 'x0', a1 = ai ? 'y1' : 'x1', o0 = ai ? 'x0' : 'y0', o1 = ai ? 'x1' : 'y1';
    const row = boxes.filter(b => b[o1] > nb[o0] && b[o0] < nb[o1]).sort((p, q) => p[a0] - q[a0]); if (!row.length) return null;
    const gaps: any[] = []; for (let i = 0; i < row.length - 1; i++) { const g = row[i + 1][a0] - row[i][a1]; if (g > 0.5) gaps.push({ g, a: row[i], b: row[i + 1] }); }
    const left = row.filter(b => b[a1] <= nb[a0] + th).sort((p, q) => q[a1] - p[a1])[0], right = row.filter(b => b[a0] >= nb[a1] - th).sort((p, q) => p[a0] - q[a0])[0];
    const size = nb[a1] - nb[a0], cands: any[] = [];
    if (left) for (const G of gaps) cands.push({ p0: left[a1] + G.g, gaps: [G, { g: G.g, a: left, b: null }] });
    if (right) for (const G of gaps) cands.push({ p0: right[a0] - G.g - size, gaps: [G, { g: G.g, a: null, b: right }] });
    if (left && right && right[a0] - left[a1] > size) { const g = (right[a0] - left[a1] - size) / 2; cands.push({ p0: left[a1] + g, gaps: [{ g, a: left, b: null }, { g, a: null, b: right }] }); }
    let best: any = null, bd = th; for (const c of cands) { const d = Math.abs(c.p0 - nb[a0]); if (d < bd) { bd = d; best = c; } }
    if (!best) return null;
    return { rel: best.p0 - nb[a0], gaps: best.gaps.map(G => Object.assign({ ai, p0: best.p0, size }, G)) };
  },
  drawInd(x) {
    const si = this.ind; if (!si || (!View.drag && !View.hoverSnap)) return;
    const C = (a, b) => View.c2s(a, b), pink = '#ff4fa3';
    x.save(); x.strokeStyle = pink; x.fillStyle = pink; x.lineWidth = 1;
    if (si.pt && si.soft) { const s = C(si.pt[0], si.pt[1]); x.beginPath(); x.arc(s[0], s[1], 3.5, 0, 7); x.fill(); }
    else if (si.pt) { const s = C(si.pt[0], si.pt[1]); x.beginPath(); x.arc(s[0], s[1], 6, 0, 7); x.stroke(); x.beginPath(); x.moveTo(s[0] - 4, s[1] - 4); x.lineTo(s[0] + 4, s[1] + 4); x.moveTo(s[0] + 4, s[1] - 4); x.lineTo(s[0] - 4, s[1] + 4); x.stroke(); }
    const nb = si.box;
    if (si.x != null) { const s = C(si.x, 0); const X = Math.round(s[0]) + .5; x.beginPath(); if (si.xb && nb) { const a = C(0, Math.min(si.xb.y0, nb.y0) - 6)[1], b = C(0, Math.max(si.xb.y1, nb.y1) + 6)[1]; x.moveTo(X, a); x.lineTo(X, b); } else { x.setLineDash([4, 3]); x.moveTo(X, 0); x.lineTo(X, View.vh); } x.stroke(); x.setLineDash([]); }
    if (si.y != null) { const s = C(0, si.y); const Y = Math.round(s[1]) + .5; x.beginPath(); if (si.yb && nb) { const a = C(Math.min(si.yb.x0, nb.x0) - 6, 0)[0], b = C(Math.max(si.yb.x1, nb.x1) + 6, 0)[0]; x.moveTo(a, Y); x.lineTo(b, Y); } else { x.setLineDash([4, 3]); x.moveTo(0, Y); x.lineTo(View.vw, Y); } x.stroke(); x.setLineDash([]); }
    // equal-spacing gap markers
    if (si.gaps && si.gaps.length && snapO().showDist) for (const G of si.gaps) {
      const ai = G.ai, nb2 = nb || { x0: 0, y0: 0, x1: 0, y1: 0 };
      const A = G.a || (ai ? { y1: nb2.y1, x0: nb2.x0, x1: nb2.x1 } : { x1: nb2.x1, y0: nb2.y0, y1: nb2.y1 }), Bb = G.b || nb2;
      const from = G.a ? (ai ? G.a.y1 : G.a.x1) : (ai ? nb2.y1 : nb2.x1), to = G.b ? (ai ? G.b.y0 : G.b.x0) : (ai ? nb2.y0 : nb2.x0);
      const mid = ai ? (Math.max(A.x0 ?? nb2.x0, Bb.x0) + Math.min(A.x1 ?? nb2.x1, Bb.x1)) / 2 : (Math.max(A.y0 ?? nb2.y0, Bb.y0) + Math.min(A.y1 ?? nb2.y1, Bb.y1)) / 2;
      const p0 = ai ? C(mid, from) : C(from, mid), p1 = ai ? C(mid, to) : C(to, mid);
      x.beginPath(); x.moveTo(p0[0], p0[1]); x.lineTo(p1[0], p1[1]); const cap = (q) => { if (ai) { x.moveTo(q[0] - 4, q[1]); x.lineTo(q[0] + 4, q[1]); } else { x.moveTo(q[0], q[1] - 4); x.lineTo(q[0], q[1] + 4); } }; cap(p0); cap(p1); x.stroke();
      this.pill(x, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, fmtNum(G.g, 0), pink);
    }
    if (si.label && View.mouse && snapO().showDist && !si.soft) { x.font = '10px system-ui'; const w = x.measureText(si.label).width + 10; x.fillStyle = 'rgba(255,79,163,.92)'; x.fillRect(View.mouse.sx + 14, View.mouse.sy - 26, w, 16); x.fillStyle = '#fff'; x.fillText(si.label, View.mouse.sx + 19, View.mouse.sy - 14); }
    x.restore();
  },
  pill(x, X, Y, t, col) { x.font = '600 10px system-ui'; const w = x.measureText(t).width + 8; x.fillStyle = col; x.beginPath(); x.roundRect ? x.roundRect(X - w / 2, Y - 8, w, 16, 4) : x.rect(X - w / 2, Y - 8, w, 16); x.fill(); x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(t, X, Y + 3.5); x.textAlign = 'start'; },
};
