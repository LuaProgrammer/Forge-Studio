import { setValue } from '../anim/keyframes';
import { segPoint, splitSeg } from '../core/geometry/path';
import { commit } from '../core/history';
import { evalLayer, isAnimated } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { KIND_PROPS } from '../core/model/schema';
import { clamp, deep, fmtNum } from '../core/util';
import { isCornerNode } from '../ui/properties/corners';
import { hasHandles, layerWorld, shapeToPath } from '../render/geometry';
import { hitLayer } from '../render/hit';
import { S, layerById } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { NodeBar, deleteSelVerts, insertVertexAll, mapPathValues } from './node-bar';
import { breakNodes, deleteSegments, joinSelected, joinWithSegment } from './path-ops';
import { toast } from '../ui/components/toast';
import { Props } from '../ui/properties/panel';
import { UI } from '../ui/ui';
import { Snap } from '../view/snap';
import { View, shiftAxis } from '../view/viewport';


/* ================= node editor ================= */
/** The Node tool's keys, the same as in VectorForge (and Inkscape). True when the key did something. */
export function nodeKey(L, e: KeyboardEvent) {
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod) return false;
  const shift: Record<string, () => void> = {
    c: () => Nodes.setType(L, 'corner'), s: () => Nodes.setType(L, 'smooth'), y: () => Nodes.setType(L, 'symmetric'), a: () => Nodes.setType(L, 'auto'),
    l: () => Nodes.segType(L, 'line'), u: () => Nodes.segType(L, 'curve'), j: () => { joinSelected(L); NodeBar.update(); }, b: () => { breakNodes(L); NodeBar.update(); },
  };
  const alt: Record<string, () => void> = { j: () => { joinWithSegment(L); NodeBar.update(); }, b: () => { deleteSegments(L); NodeBar.update(); } };
  const code = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : k;
  if (e.altKey && !e.shiftKey && alt[code]) { alt[code](); return true; }
  if (e.shiftKey && !e.altKey && shift[k] && S.selVerts.size) { shift[k](); return true; }
  if (e.key === 'Insert' || e.key === '+') { Nodes.insertSelected(L); return true; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.selVerts.size) { deleteSelVerts(L); commit('Delete nodes'); UI.live(); NodeBar.update(); return true; }
  return false;
}
export function enterNodeEdit(L) {
  if (!L) { toast('Select a path or shape first'); return; }
  if (L.type === 'text') { toast('Text has no nodes — use Layer › Text to shapes first'); return; }
  if (L.type === 'shape') { const animated = (KIND_PROPS[L.kind] || []).some(n => isAnimated(L, n)); shapeToPath(L); commit('Convert to path'); toast(animated ? 'Converted to a path (shape keyframes baked into path keyframes) — Ctrl+Z to undo' : 'Converted to an editable path — Ctrl+Z to undo'); }
  if (L.type !== 'path') { toast('Only paths and shapes have nodes'); return; }
  S.sel = L.id; S.nodeEdit = L.id; S.selVerts.clear(); if (S.pen) View.finishPen();
  S.tool = 'node'; UI.refreshAll(); NodeBar.show();
}
export function exitNodeEdit() { if (S.tool !== 'node') return; S.nodeEdit = null; S.selVerts.clear(); S.tool = 'select'; NodeBar.hide(); UI.toolbar(); Props.build(); View.request(); }
export const Nodes = {
  layer() { const L = layerById(S.nodeEdit); return L && L.type === 'path' ? L : null; },
  geo(L) { const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev); return { ev, M, T: View.T(M), subs: ev.path || [] }; },
  showHandlesFor(si, vi, sub) { const n = sub.p.length; return S.selVerts.has(si + ':' + vi) || S.selVerts.has(si + ':' + ((vi + 1) % n)) || S.selVerts.has(si + ':' + ((vi - 1 + n) % n)); },
  /* corner radius handle for a selected corner node: returns {pos(screen), dir, k} */
  cornerInfo(sub, vi, T) {
    const p = sub.p, n = p.length, v = p[vi]; if (!isCornerNode(sub, vi)) return null;
    const A = p[(vi - 1 + n) % n], B = p[(vi + 1) % n];
    const s = T(v[0], v[1]);
    // Where the outline leaves the corner: along its own handle, or toward the neighbor's.
    const sa = v[2] || v[3] ? T(v[0] + v[2], v[1] + v[3]) : T(A[0] + (A[4] || 0), A[1] + (A[5] || 0)), sb = v[4] || v[5] ? T(v[0] + v[4], v[1] + v[5]) : T(B[0] + (B[2] || 0), B[1] + (B[3] || 0));
    let ax = sa[0] - s[0], ay = sa[1] - s[1], bx = sb[0] - s[0], by = sb[1] - s[1]; const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (la < 1 || lb < 1) return null;
    ax /= la; ay /= la; bx /= lb; by /= lb; let mx = ax + bx, my = ay + by; const ml = Math.hypot(mx, my); if (ml < 1e-3) return null; mx /= ml; my /= ml;
    const theta = Math.acos(clamp(ax * bx + ay * by, -1, 1)), k = 1 / Math.sin(theta / 2) - 1;
    return { s, dir: [mx, my], k, theta };
  },
  draw(x, L, ev, acc) {
    const { T, subs, M } = this.geo(L), sc = Math.hypot(M.a, M.b) * S.zoom;
    x.strokeStyle = acc; x.lineWidth = 1.2;
    for (const sub of subs) {
      const p = sub.p, n = p.length; if (!n) continue;
      x.beginPath(); const s0 = T(p[0][0], p[0][1]); x.moveTo(s0[0], s0[1]);
      for (let i = 0; i < (sub.c ? n : n - 1); i++) { const a = p[i], b = p[(i + 1) % n], c1 = T(a[0] + a[4], a[1] + a[5]), c2 = T(b[0] + b[2], b[1] + b[3]), e = T(b[0], b[1]); x.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], e[0], e[1]); }
      if (sub.c) x.closePath(); x.stroke();
    }
    const inPen = S.pen && S.pen.lid === L.id;
    subs.forEach((sub, si) => sub.p.forEach((v, vi) => {
      const key = si + ':' + vi, sel = S.selVerts.has(key), s = T(v[0], v[1]);
      if ((!inPen && this.showHandlesFor(si, vi, sub)) || (inPen && S.pen.si === si && vi === sub.p.length - 1)) {
        for (const [hx, hy] of [[v[2], v[3]], [v[4], v[5]]]) { if (!hx && !hy) continue; const hs = T(v[0] + hx, v[1] + hy); x.strokeStyle = acc; x.lineWidth = 1; x.beginPath(); x.moveTo(s[0], s[1]); x.lineTo(hs[0], hs[1]); x.stroke(); x.fillStyle = '#fff'; x.beginPath(); x.arc(hs[0], hs[1], 3.2, 0, 7); x.fill(); x.stroke(); }
      }
      const smooth = hasHandles(v);
      x.fillStyle = sel ? acc : '#fff'; x.strokeStyle = sel ? '#fff' : acc; x.lineWidth = 1.2;
      x.beginPath(); if (smooth) x.arc(s[0], s[1], 4, 0, 7); else { x.moveTo(s[0], s[1] - 5); x.lineTo(s[0] + 5, s[1]); x.lineTo(s[0], s[1] + 5); x.lineTo(s[0] - 5, s[1]); x.closePath(); } x.fill(); x.stroke();
      if (sel && !inPen) { const ci = this.cornerInfo(sub, vi, T); if (ci) { const r = (v[6] || 0) * sc, dist = Math.max(r * ci.k, 14), hp = [ci.s[0] + ci.dir[0] * dist, ci.s[1] + ci.dir[1] * dist]; x.strokeStyle = '#ff4fa3'; x.setLineDash([2, 2]); x.beginPath(); x.moveTo(ci.s[0], ci.s[1]); x.lineTo(hp[0], hp[1]); x.stroke(); x.setLineDash([]); x.fillStyle = '#fff'; x.beginPath(); x.arc(hp[0], hp[1], 4, 0, 7); x.fill(); x.stroke(); } }
      if (vi === 0 && !sub.c && inPen && sub.p.length > 1) { x.strokeStyle = acc; x.beginPath(); x.arc(s[0], s[1], 8, 0, 7); x.stroke(); }
    }));
  },
  hit(L, e) {
    const { T, subs, M } = this.geo(L), sc = Math.hypot(M.a, M.b) * S.zoom;
    // corner radius handles first
    for (const key of S.selVerts) { const [si, vi] = key.split(':').map(Number), sub = subs[si]; if (!sub || !sub.p[vi]) continue; const ci = this.cornerInfo(sub, vi, T); if (!ci) continue; const r = (sub.p[vi][6] || 0) * sc, dist = Math.max(r * ci.k, 14), hp = [ci.s[0] + ci.dir[0] * dist, ci.s[1] + ci.dir[1] * dist]; if (Math.hypot(hp[0] - e.sx, hp[1] - e.sy) < 6) return { part: 'radius', si, vi, ci }; }
    for (let si = 0; si < subs.length; si++) for (let vi = 0; vi < subs[si].p.length; vi++) {
      const v = subs[si].p[vi]; if (!this.showHandlesFor(si, vi, subs[si])) continue;
      if (v[4] || v[5]) { const s = T(v[0] + v[4], v[1] + v[5]); if (Math.hypot(s[0] - e.sx, s[1] - e.sy) < 6) return { si, vi, part: 'out' }; }
      if (v[2] || v[3]) { const s = T(v[0] + v[2], v[1] + v[3]); if (Math.hypot(s[0] - e.sx, s[1] - e.sy) < 6) return { si, vi, part: 'in' }; }
    }
    for (let si = 0; si < subs.length; si++) for (let vi = 0; vi < subs[si].p.length; vi++) { const v = subs[si].p[vi], s = T(v[0], v[1]); if (Math.hypot(s[0] - e.sx, s[1] - e.sy) < 7) return { si, vi, part: 'v' }; }
    let best: any = null;
    subs.forEach((sub, si) => { const p = sub.p, n = p.length; for (let i = 0; i < (sub.c ? n : n - 1); i++) { const a = p[i], b = p[(i + 1) % n]; for (let k = 1; k < 40; k++) { const t = k / 40, pt = segPoint(a, b, t), s = T(pt[0], pt[1]), d = Math.hypot(s[0] - e.sx, s[1] - e.sy); if (d < 6 && (!best || d < best.d)) best = { part: 'seg', si, i, t, d }; } } });
    return best;
  },
  cursor(p) { const L = this.layer(); if (!L) return 'default'; const h = this.hit(L, p); return !h ? 'crosshair' : h.part === 'seg' ? 'copy' : h.part === 'radius' ? 'ew-resize' : 'pointer'; },
  down(e, p) {
    const L = this.layer();
    if (!L) { const hit = hitLayer(p.c, S.t, View.hitCtx); if (hit) enterNodeEdit(hit); return; }
    const hv = this.hit(L, p);
    if (!hv) {
      const other = hitLayer(p.c, S.t, View.hitCtx);
      if (other && other.id !== L.id && (other.type === 'path' || other.type === 'shape')) { enterNodeEdit(other); return; }
      View.drag = { type: 'marquee', x0: p.sx, y0: p.sy, r: null, add: e.shiftKey, base: new Set(e.shiftKey ? S.selVerts : []) };
      if (!e.shiftKey) S.selVerts.clear(); View.request(); NodeBar.update(); return;
    }
    const path0 = deep(evalProp(L, 'path', S.t));
    if (hv.part === 'radius') { View.drag = { type: 'nradius', L, hv, path0, tip: () => 'Corner radius: ' + fmtNum(evalProp(L, 'path', S.t)[hv.si].p[hv.vi][6] || 0, 1) }; return; }
    if (hv.part === 'seg') {
      if (!e.shiftKey) S.selVerts.clear(); const n = path0[hv.si].p.length; S.selVerts.add(hv.si + ':' + hv.i); S.selVerts.add(hv.si + ':' + ((hv.i + 1) % n));
      View.drag = { type: 'nseg', L, hv, path0, c0: View.toLocal(L, p.c), moved: false }; View.request(); NodeBar.update(); return;
    }
    const key = hv.si + ':' + hv.vi;
    if (hv.part === 'v' && e.altKey) { this.toggleSmooth(L, hv.si, hv.vi); return; }
    if (hv.part === 'v') { if (e.shiftKey) { S.selVerts.has(key) ? S.selVerts.delete(key) : S.selVerts.add(key); } else if (!S.selVerts.has(key)) { S.selVerts.clear(); S.selVerts.add(key); } }
    View.drag = { type: 'nvert', L, hv, c0: View.toLocal(L, p.c), path0, alt: e.altKey, moved: false };
    View.request(); NodeBar.update(); Props.update();
  },
  move(e, p, D) {
    if (D.type === 'marquee') {
      const r = { x: Math.min(D.x0, p.sx), y: Math.min(D.y0, p.sy), w: Math.abs(p.sx - D.x0), h: Math.abs(p.sy - D.y0) }; D.r = r;
      const L = this.layer(); if (!L) return true; const { T, subs } = this.geo(L);
      S.selVerts = new Set(D.base);
      subs.forEach((sub, si) => sub.p.forEach((v, vi) => { const s = T(v[0], v[1]); if (s[0] >= r.x && s[0] <= r.x + r.w && s[1] >= r.y && s[1] <= r.y + r.h) S.selVerts.add(si + ':' + vi); }));
      View.request(); return true;
    }
    if (D.type === 'nvert') {
      const L = D.L, path = deep(D.path0), v0 = D.path0[D.hv.si].p[D.hv.vi];
      let q = View.toLocal(L, p.c);
      if (!D.moved && Math.hypot(q[0] - D.c0[0], q[1] - D.c0[1]) * S.zoom < 2) return true; D.moved = true;
      if (D.hv.part === 'v') {
        const M = layerWorld(L, S.t), w0 = M.transformPoint(new DOMPoint(v0[0], v0[1])), dc = [p.c[0] - View.evtC0(D, L)[0], p.c[1] - View.evtC0(D, L)[1]];
        let tgt = [w0.x + dc[0], w0.y + dc[1]];
        const lockA = shiftAxis(D, e, p); if (lockA === 'x') tgt[1] = w0.y; else if (lockA === 'y') tgt[0] = w0.x;
        const ex = new Set([...S.selVerts].map(k => L.id + ':' + k)); tgt = Snap.point(tgt, e, { exclude: ex });
        if (lockA === 'x') tgt[1] = w0.y; else if (lockA === 'y') tgt[0] = w0.x;
        const ql = M.inverse().transformPoint(new DOMPoint(tgt[0], tgt[1])), dx = ql.x - v0[0], dy = ql.y - v0[1];
        for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const w = path[si] && path[si].p[vi], o = D.path0[si] && D.path0[si].p[vi]; if (w) { w[0] = o[0] + dx; w[1] = o[1] + dy; } }
      } else {
        // both handles of the node move together (same rotation + same change in length); Shift locks the angle; Alt moves one handle alone
        const o = v0, isOut = D.hv.part === 'out', ix = isOut ? 4 : 2, jx = isOut ? 2 : 4, v = path[D.hv.si].p[D.hv.vi];
        const h0 = [o[ix], o[ix + 1]], l0 = Math.hypot(h0[0], h0[1]); let hn = [q[0] - o[0], q[1] - o[1]];
        if (e.shiftKey && l0 > 0.01) { const ux = h0[0] / l0, uy = h0[1] / l0, dd2 = Math.max(0, hn[0] * ux + hn[1] * uy); hn = [ux * dd2, uy * dd2]; }
        v[ix] = hn[0]; v[ix + 1] = hn[1];
        const dRot = l0 > 0.01 ? Math.atan2(hn[1], hn[0]) - Math.atan2(h0[1], h0[0]) : 0, dLen = Math.hypot(hn[0], hn[1]) - l0;
        const xf = (w0, w, k, dr, dl) => { const ax = w0[k], ay = w0[k + 1], al = Math.hypot(ax, ay); if (al < 0.01) return; const ang = Math.atan2(ay, ax) + dr, len = Math.max(0, al + dl); w[k] = Math.cos(ang) * len; w[k + 1] = Math.sin(ang) * len; };
        if (!e.altKey && !D.alt) xf(o, v, jx, dRot, dLen);
        const mode = Prefs.linkHandles || 'both';
        if (mode !== 'none' && S.selVerts.size > 1 && !e.altKey) {
          const dr = mode === 'both' || mode === 'rotation' ? dRot : 0, dl = mode === 'both' || mode === 'distance' ? dLen : 0;
          for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); if (si === D.hv.si && vi === D.hv.vi) continue; const w0 = D.path0[si] && D.path0[si].p[vi], w = path[si] && path[si].p[vi]; if (!w0 || !w) continue; xf(w0, w, ix, dr, dl); xf(w0, w, jx, dr, dl); }
        }
      }
      setValue(L, 'path', path); UI.live(); return true;
    }
    if (D.type === 'nseg') {
      const L = D.L, q = View.toLocal(L, p.c); if (!D.moved && Math.hypot(q[0] - D.c0[0], q[1] - D.c0[1]) * S.zoom < 3) return true; D.moved = true;
      const path = deep(D.path0), sub = path[D.hv.si], n = sub.p.length, a = sub.p[D.hv.i], b = sub.p[(D.hv.i + 1) % n], t = clamp(D.hv.t, 0.05, 0.95);
      const a0 = D.path0[D.hv.si].p[D.hv.i], b0 = D.path0[D.hv.si].p[(D.hv.i + 1) % n];
      let h1 = [a0[4], a0[5]], h2 = [b0[2], b0[3]];
      if (!h1[0] && !h1[1] && !h2[0] && !h2[1]) { h1 = [(b0[0] - a0[0]) / 3, (b0[1] - a0[1]) / 3]; h2 = [(a0[0] - b0[0]) / 3, (a0[1] - b0[1]) / 3]; }
      const base = segPoint([a0[0], a0[1], 0, 0, h1[0], h1[1]], [b0[0], b0[1], h2[0], h2[1], 0, 0], t);
      const off = [q[0] - base[0], q[1] - base[1]], c = 1 / (3 * (1 - t) * t * ((1 - t) * (1 - t) + t * t));
      a[4] = h1[0] + off[0] * (1 - t) * c; a[5] = h1[1] + off[1] * (1 - t) * c; b[2] = h2[0] + off[0] * t * c; b[3] = h2[1] + off[1] * t * c;
      setValue(L, 'path', path); UI.live(); return true;
    }
    if (D.type === 'nradius') {
      const L = D.L, ci = D.hv.ci, M = layerWorld(L, S.t), sc = Math.hypot(M.a, M.b) * S.zoom;
      const s = (p.sx - ci.s[0]) * ci.dir[0] + (p.sy - ci.s[1]) * ci.dir[1];
      const r = Math.max(0, Math.round(s / Math.max(1e-6, ci.k) / sc * 10) / 10);
      const path = deep(D.path0); for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const v = path[si] && path[si].p[vi]; if (v && isCornerNode(path[si], vi)) v[6] = r; }
      setValue(L, 'path', path); UI.live(); NodeBar.update(); return true;
    }
    return false;
  },
  up(e, D) {
    if (D.type === 'marquee') { NodeBar.update(); View.request(); return; }
    if (D.type === 'nvert' && D.moved) commit('Move nodes');
    if (D.type === 'nseg' && D.moved) commit('Bend segment');
    if (D.type === 'nradius') commit('Corner radius');
    NodeBar.update(); Props.update();
  },
  dbl(e, p) {
    const L = this.layer(); if (!L) return;
    const hv = this.hit(L, p);
    if (hv && hv.part === 'seg') { insertVertexAll(L, hv.si, hv.i, hv.t); commit('Add node'); UI.live(); NodeBar.update(); return; }
    if (hv && hv.part === 'v') { this.toggleSmooth(L, hv.si, hv.vi); return; }
    if (!hv && !hitLayer(p.c, S.t, View.hitCtx)) exitNodeEdit();
  },
  toggleSmooth(L, si, vi) { const v = evalProp(L, 'path', S.t)[si].p[vi]; this.setType(L, hasHandles(v) ? 'corner' : 'smooth', new Set([si + ':' + vi])); },
  /* node type operations on the given (or selected) nodes at the current time */
  setType(L, type, keys = S.selVerts) {
    const path = deep(evalProp(L, 'path', S.t));
    for (const k of keys) {
      const [si, vi] = k.split(':').map(Number), sub = path[si]; if (!sub) continue; const v = sub.p[vi], n = sub.p.length; if (!v) continue;
      if (type === 'corner') { v[2] = v[3] = v[4] = v[5] = 0; continue; }
      if (type === 'auto') {
        // Auto-smooth (VectorForge): the tangent follows the neighbors, each handle a third of the way there.
        const p0 = sub.c || vi > 0 ? sub.p[(vi - 1 + n) % n] : v, p1 = sub.c || vi < n - 1 ? sub.p[(vi + 1) % n] : v;
        const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dl = Math.hypot(dx, dy) || 1;
        const a1 = Math.hypot(v[0] - p0[0], v[1] - p0[1]) / 3, b1 = Math.hypot(p1[0] - v[0], p1[1] - v[1]) / 3;
        v[2] = -dx / dl * a1; v[3] = -dy / dl * a1; v[4] = dx / dl * b1; v[5] = dy / dl * b1; v[6] = 0; continue;
      }
      const a = sub.p[(vi - 1 + n) % n], b = sub.p[(vi + 1) % n], useA = sub.c || vi > 0, useB = sub.c || vi < n - 1;
      let li = Math.hypot(v[2], v[3]), lo = Math.hypot(v[4], v[5]);
      let tx, ty;
      if (li > 0.01 || lo > 0.01) { tx = lo > 0.01 ? v[4] : -v[2]; ty = lo > 0.01 ? v[5] : -v[3]; }
      else { const pa = useA ? a : v, pb = useB ? b : v; tx = pb[0] - pa[0]; ty = pb[1] - pa[1]; }
      const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      if (li < 0.01) li = useA ? Math.hypot(v[0] - a[0], v[1] - a[1]) / 3 : 0; if (lo < 0.01) lo = useB ? Math.hypot(b[0] - v[0], b[1] - v[1]) / 3 : 0;
      if (type === 'symmetric') { const m = (li + lo) / 2; li = lo = m; }
      v[2] = -tx * li; v[3] = -ty * li; v[4] = tx * lo; v[5] = ty * lo; v[6] = 0;
    }
    setValue(L, 'path', path); commit('Node type'); UI.live(); NodeBar.update();
  },
  segType(L, type) {
    const path = deep(evalProp(L, 'path', S.t)); let n0 = 0;
    path.forEach((sub, si) => { const n = sub.p.length; for (let i = 0; i < (sub.c ? n : n - 1); i++) { const j = (i + 1) % n; if (!S.selVerts.has(si + ':' + i) || !S.selVerts.has(si + ':' + j)) continue; const a = sub.p[i], b = sub.p[j]; n0++; if (type === 'line') { a[4] = a[5] = 0; b[2] = b[3] = 0; } else { a[4] = (b[0] - a[0]) / 3; a[5] = (b[1] - a[1]) / 3; b[2] = (a[0] - b[0]) / 3; b[3] = (a[1] - b[1]) / 3; } } });
    if (!n0) return toast('Select two neighboring nodes'); setValue(L, 'path', path); commit(type === 'line' ? 'Straighten segment' : 'Curve segment'); UI.live();
  },
  insertSelected(L) {
    const path = evalProp(L, 'path', S.t), segs: any[] = [];
    path.forEach((sub, si) => { const n = sub.p.length; for (let i = 0; i < (sub.c ? n : n - 1); i++) if (S.selVerts.has(si + ':' + i) && S.selVerts.has(si + ':' + ((i + 1) % n))) segs.push([si, i]); });
    if (!segs.length) { const k = [...S.selVerts][0]; if (!k) return toast('Select nodes first (or double-click a segment)'); const [si, vi] = k.split(':').map(Number); const n = path[si].p.length; if (!path[si].c && vi === n - 1) return toast('Select two neighboring nodes'); segs.push([si, vi]); }
    // Old and new nodes stay selected (as in VectorForge): each split moves the nodes after it one along.
    const picked = path.map((sub, si) => sub.p.map((_, vi) => S.selVerts.has(si + ':' + vi)));
    segs.sort((a, b) => b[0] - a[0] || b[1] - a[1]).forEach(([si, i]) => { picked[si].splice(i + 1, 0, true); mapPathValues(L, v => { if (v[si] && v[si].p.length > i) v[si] = splitSeg(v[si], i, 0.5); return v; }); });
    S.selVerts.clear();
    picked.forEach((sub, si) => sub.forEach((on, vi) => { if (on) S.selVerts.add(si + ':' + vi); }));
    commit('Insert nodes'); UI.live(); NodeBar.update();
  },
  radiusValue(L) { const path = evalProp(L, 'path', S.t); for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const v = path[si] && path[si].p[vi]; if (v && isCornerNode(path[si], vi)) return v[6] || 0; } return null; },
  setRadius(L, r, final) { const path = deep(evalProp(L, 'path', S.t)); let n = 0; for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const v = path[si] && path[si].p[vi]; if (v && isCornerNode(path[si], vi)) { v[6] = Math.max(0, r); n++; } } if (!n) return; setValue(L, 'path', path); UI.live(); if (final) commit('Corner radius'); },
  selectAll(L) { const path = evalProp(L, 'path', S.t); S.selVerts.clear(); path.forEach((s, si) => s.p.forEach((_, vi) => S.selVerts.add(si + ':' + vi))); View.request(); NodeBar.update(); },
  nudge(L, dx, dy) {
    const M = layerWorld(L, S.t), inv = new DOMMatrix([M.a, M.b, M.c, M.d, 0, 0]).inverse(), d = inv.transformPoint(new DOMPoint(dx, dy));
    const path = deep(evalProp(L, 'path', S.t)); for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const v = path[si] && path[si].p[vi]; if (v) { v[0] += d.x; v[1] += d.y; } }
    setValue(L, 'path', path); commit('Nudge nodes'); UI.live();
  },
};

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupNodeEditor() {
  View.evtC0 = (D, L) => { if (!D._c0w) { const M = layerWorld(L, S.t); const q = M.transformPoint(new DOMPoint(D.c0[0], D.c0[1])); D._c0w = [q.x, q.y]; } return D._c0w; };
}
