// The Motion path tool (Shift+G): the way a layer travels between its Position keyframes, edited like a path.
//  • click a keyframe to select it, Shift+click adds, drag a box around several; drag one and the selected ones move too
//  • Ctrl+double-click a keyframe: smooth ↔ corner, for every selected keyframe when it is one of them (as VectorForge's nodes)
//  • drag a round handle to bend the path (Alt: that side alone); drag the line itself to pull it there
//  • double-click the line to add a keyframe where it is; Del removes the selected ones; arrows nudge them
//  • everything else is in the bar: node types, flow, even speed, direction, turning along the path, how the line looks
// The selected keyframes are the timeline's, so easing, copy and delete work on them as usual.
import { alignNode, cornerNode, flowSelected, isCusp, smoothNode } from '../anim/flow';
import { clearAnim, keyRef, toggleKey, toggleKeyAt } from '../anim/keyframes';
import { setTime } from '../anim/playback';
import { commit } from '../core/history';
import { addLayer, selectLayer } from '../core/layer-ops';
import { flowsAt, isAnimated, keyAt, sortKeys, spatialLength } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P, newLayer, setStatic } from '@forge/motion/core/model/project';
import { V } from '@forge/motion/core/geometry/path';
import { clamp, deep } from '@forge/motion/core/util';
import { NONE, solid } from '../demos/demos';
import { centerPath } from '../io/svg-import';
import { parentWorld } from '@forge/motion/render/geometry';
import { hitLayer } from '../render/hit';
import { EPS, S, selLayer, snapT, tf } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { bar, ControlBar, type BarGroups } from '../ui/control-bar';
import { dd } from '../ui/components/dropdown-field';
import { EaseUI } from '../ui/easing/ease-panel';
import { toast } from '../ui/components/toast';
import { Timeline } from '../ui/timeline/timeline';
import { drawKey, keyLook } from '../ui/timeline/key-look';
import { accentA } from '../ui/theme';
import { UI } from '../ui/ui';
import { pathLook, pathPoint, type PathLook } from '../view/motion-path-line';
import { Snap } from '../view/snap';
import { View } from '../view/viewport';

type Kind = 'smooth' | 'corner' | 'symmetric' | 'auto';
const r2 = (v: number) => Math.round(v * 100) / 100;
const keysOf = (L: any): any[] => L.props.position.k;
const picked = (L: any, k: any) => S.selKeys.has(keyRef(L, 'position', k));
const chosen = (L: any) => keysOf(L).filter((k) => picked(L, k));
const pick = (L: any, ks: any[], add = false) => { if (!add) S.selKeys.clear(); for (const k of ks) S.selKeys.add(keyRef(L, 'position', k)); EaseUI.refresh(); Timeline.draw(); ControlBar.refresh(); View.request(); };
const curved = (k: any) => !!(k.to || k.ti);
const setLook = (p: Partial<PathLook>) => { Prefs.motionPath = { ...(Prefs.motionPath ?? {}), ...p }; savePrefs(); View.request(); ControlBar.rebuild(); };

/** Set the kind of some keyframes' nodes. */
function setKind(L: any, ks: any[], kind: Kind) {
  const all = keysOf(L);
  for (const k of ks) {
    const i = all.indexOf(k);
    if (kind === 'corner') cornerNode(k);
    else if (kind === 'auto' || !curved(k)) smoothNode(all, i);
    else alignNode(all, i);
    if (kind === 'symmetric' && k.to && k.ti) { const a = Math.hypot(k.to[0], k.to[1]), b = Math.hypot(k.ti[0], k.ti[1]), m = (a + b) / 2; if (a && b) { k.to = k.to.map((v) => r2((v / a) * m)); k.ti = k.ti.map((v) => r2((v / b) * m)); } }
  }
}
/** Positions of a set of keys, composition space. */
const centre = (L: any, ks: any[]) => { const q = ks.map((k) => parentWorld(L, k.t).transformPoint(new DOMPoint(k.v[0], k.v[1]))), xs = q.map((p) => p.x), ys = q.map((p) => p.y); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; };
/** A composition-space movement in the key's own (parent) space. */
const inParent = (L: any, k: any, d: number[]) => { const m = parentWorld(L, k.t), q = new DOMMatrix([m.a, m.b, m.c, m.d, 0, 0]).inverse().transformPoint(new DOMPoint(d[0], d[1])); return [q.x, q.y]; };
const done = (label: string) => { commit(label); UI.live(); ControlBar.rebuild(); View.request(); };

export const MotionTool = {
  layer() { const L = selLayer(); return L && isAnimated(L, 'position') ? L : null; },
  items(L) {
    return keysOf(L).map((k) => {
      const PM = parentWorld(L, k.t), T = (v) => { const q = PM.transformPoint(new DOMPoint(v[0], v[1])); return View.c2s(q.x, q.y); };
      return { k, PM, s: T(k.v), to: k.to ? T([k.v[0] + k.to[0], k.v[1] + k.to[1]]) : null, ti: k.ti ? T([k.v[0] + k.ti[0], k.v[1] + k.ti[1]]) : null };
    });
  },
  /** The handles that show: those of the selected keyframes, or all of them when none is selected. */
  shown(L) { const any = chosen(L).length > 0; return this.items(L).map((it) => ({ ...it, ...(any && !picked(L, it.k) ? { to: null, ti: null } : {}) })); },
  hit(L, p) {
    const its = this.shown(L);
    for (const it of its) if (Math.hypot(it.s[0] - p.sx, it.s[1] - p.sy) < Math.max(7, 4.5 * keyLook().size + 2)) return { it, part: 'key' };
    for (const it of its) for (const part of ['to', 'ti']) if (it[part] && Math.hypot(it[part][0] - p.sx, it[part][1] - p.sy) < 7) return { it, part };
    return null;
  },
  /** The part of the line under the pointer: between keys i and i + 1, at a time, `u` along its curve. */
  lineAt(L, p): { i: number; t: number; u: number } | null {
    const ks = keysOf(L); if (ks.length < 2) return null;
    let best: any = null, bd = 7;
    for (let i = 0; i < ks.length - 1; i++) {
      const a = ks[i], b = ks[i + 1]; if (a.e === 'hold') continue;
      const n = Math.max(8, Math.min(200, Math.round((b.t - a.t) * P.fps * 2)));
      for (let j = 1; j < n; j++) { const t = a.t + ((b.t - a.t) * j) / n, s = pathPoint(L, t), d = Math.hypot(s[0] - p.sx, s[1] - p.sy); if (d < bd) { bd = d; best = { i, t }; } }
    }
    if (!best) return null;
    // Which point of the curve that is (its own parameter, whatever the easing).
    const a = ks[best.i], b = ks[best.i + 1], v = evalProp(L, 'position', best.t), t0 = a.to || [0, 0], t1 = b.ti || [0, 0]; let u = 0.5, du = Infinity;
    for (let j = 1; j < 60; j++) { const s = j / 60, w = 1 - s, q = [0, 1].map((c) => w * w * w * a.v[c] + 3 * w * w * s * (a.v[c] + t0[c]) + 3 * w * s * s * (b.v[c] + t1[c]) + s * s * s * b.v[c]), d = Math.hypot(q[0] - v[0], q[1] - v[1]); if (d < du) { du = d; u = s; } }
    return { i: best.i, t: best.t, u };
  },
  cursor(p) { const L = this.layer(); if (!L) return 'default'; const h0 = this.hit(L, p); return h0 ? (h0.part === 'key' ? 'move' : 'pointer') : this.lineAt(L, p) ? 'grab' : 'default'; },
  lastCtrl: null as null | { k: unknown; t: number },
  down(e, p) {
    const L = this.layer(), ctrl = e.ctrlKey || e.metaKey;
    const other = () => { const hit = hitLayer(p.c, S.t, View.hitCtx); if (!hit || hit.id === L?.id) return false; selectLayer(hit.id); if (!isAnimated(hit, 'position')) toast('This layer’s Position has no keyframes yet: “Add keyframe” in the bar starts one'); return true; };
    if (!L) { other(); return; }
    const h0 = this.hit(L, p), ks = keysOf(L);
    if (h0?.part === 'key') {
      const k = h0.it.k, was = picked(L, k);
      // One Ctrl+press is an ordinary one, so a key can be dragged along one axis without changing its kind.
      const now = performance.now(), twice = ctrl && this.lastCtrl?.k === k && now - this.lastCtrl.t < 400;
      this.lastCtrl = ctrl && !twice ? { k, t: now } : null;
      if (twice || e.altKey) {
        // All the selected ones together, when this is one of them: all smooth first, then all corners.
        const set = was && !e.altKey ? chosen(L) : [k], inner = set.filter((x) => ks.indexOf(x) > 0 && ks.indexOf(x) < ks.length - 1), able = inner.length ? inner : set;
        if (!was && !e.altKey) pick(L, [k]);
        const smooth = able.some((x) => !curved(x) || isCusp(x));
        setKind(L, set, smooth ? 'smooth' : 'corner'); done(smooth ? 'Smooth nodes' : 'Corner nodes'); return;
      }
      if (e.shiftKey) { if (was) { S.selKeys.delete(keyRef(L, 'position', k)); pick(L, [], true); return; } pick(L, [k], true); } else if (!was) pick(L, [k]);
      View.drag = { tool: 'motion', L, kind: 'keys', lead: k, set: chosen(L).map((x) => ({ k: x, v: [...x.v] })), c0: p.c, moved: false, was };
      return;
    }
    if (h0) { View.drag = { tool: 'motion', L, kind: 'handle', h: h0, inv: h0.it.PM.inverse(), k0: deep(h0.it.k) }; return; }
    const at = this.lineAt(L, p);
    if (at) { const a = ks[at.i], b = ks[at.i + 1]; View.drag = { tool: 'motion', L, kind: 'line', at, a, b, to: [...(a.to || [0, 0])], ti: [...(b.ti || [0, 0])], c0: p.c, moved: false, shift: e.shiftKey }; return; }
    if (!e.shiftKey && other()) return;
    View.drag = { tool: 'motion', L, kind: 'box', x0: p.sx, y0: p.sy, r: null, base: e.shiftKey ? chosen(L) : [] };
  },
  move(e, p, D) {
    const L = D.L, ctrl = e.ctrlKey || e.metaKey;
    if (D.kind === 'box') {
      const r = (D.r = { x: Math.min(D.x0, p.sx), y: Math.min(D.y0, p.sy), w: Math.abs(p.sx - D.x0), h: Math.abs(p.sy - D.y0) });
      pick(L, [...D.base, ...this.items(L).filter((it) => it.s[0] >= r.x && it.s[0] <= r.x + r.w && it.s[1] >= r.y && it.s[1] <= r.y + r.h).map((it) => it.k)]); return;
    }
    if (D.kind === 'keys') {
      let d = [p.c[0] - D.c0[0], p.c[1] - D.c0[1]]; if (!D.moved && Math.hypot(d[0], d[1]) * S.zoom < 3) return; D.moved = true;
      if (ctrl) { if (Math.abs(d[0]) > Math.abs(d[1])) d[1] = 0; else d[0] = 0; }
      // The keyframe that was taken lands on guides, the grid and other layers; the others keep their distance to it.
      const lead = D.set.find((x) => x.k === D.lead) ?? D.set[0], m = parentWorld(L, lead.k.t), q = m.transformPoint(new DOMPoint(lead.v[0], lead.v[1])), to = [q.x + d[0], q.y + d[1]], sn = Snap.point(to, e, { skip: new Set([L.id]) });
      if (!ctrl || d[0]) d[0] += sn[0] - to[0]; if (!ctrl || d[1]) d[1] += sn[1] - to[1];
      for (const x of D.set) { const l = inParent(L, x.k, d); x.k.v = [r2(x.v[0] + l[0]), r2(x.v[1] + l[1])]; }
      L.props.position.v = deep(keysOf(L)[0].v); UI.live(); return;
    }
    if (D.kind === 'line') {
      const d0 = [p.c[0] - D.c0[0], p.c[1] - D.c0[1]]; if (!D.moved && Math.hypot(d0[0], d0[1]) * S.zoom < 3) return; D.moved = true;
      // Both handles share the pull, by how near the taken point is to each end; the point stays under the pointer.
      const u = D.at.u, w = 1 - u, A = 3 * w * w * u, B = 3 * w * u * u, d = inParent(L, D.a, d0), n = A * w + B * u;
      const base = (v, o, f) => (Math.hypot(v[0], v[1]) > 1e-6 ? v : [(o[0] - f[0]) / 3, (o[1] - f[1]) / 3]), t0 = base(D.to, D.b.v, D.a.v), t1 = base(D.ti, D.a.v, D.b.v);
      D.a.to = [r2(t0[0] + (d[0] * w) / n), r2(t0[1] + (d[1] * w) / n)]; D.b.ti = [r2(t1[0] + (d[0] * u) / n), r2(t1[1] + (d[1] * u) / n)];
      UI.live(); return;
    }
    const k = D.h.it.k, part = D.h.part, q = D.inv.transformPoint(new DOMPoint(p.c[0], p.c[1])), tan = [r2(q.x - k.v[0]), r2(q.y - k.v[1])], other = part === 'to' ? 'ti' : 'to';
    if (ctrl) { const l = Math.hypot(tan[0], tan[1]), a = (Math.round((Math.atan2(tan[1], tan[0]) * 12) / Math.PI) * Math.PI) / 12; tan[0] = r2(Math.cos(a) * l); tan[1] = r2(Math.sin(a) * l); }
    k[part] = tan;
    // The other side turns along, unless Alt is held or the node was a cusp already.
    const ks = keysOf(L), i = ks.indexOf(k), has = other === 'to' ? i < ks.length - 1 : i > 0;
    if (!e.altKey && !isCusp(D.k0) && has) { const ol = D.k0[other] ? Math.hypot(D.k0[other][0], D.k0[other][1]) : Math.hypot(tan[0], tan[1]), l = Math.hypot(tan[0], tan[1]) || 1; k[other] = [r2((-tan[0] / l) * ol), r2((-tan[1] / l) * ol)]; }
    UI.live();
  },
  up(_e, _p, D) {
    const L = D.L;
    if (D.kind === 'box') { if (!D.r || (D.r.w < 3 && D.r.h < 3)) pick(L, D.base); return; }
    if (D.kind === 'keys') { if (D.moved) done('Move keyframes'); else { if (!_e.shiftKey && D.was && D.set.length > 1) pick(L, [D.lead]); setTime(D.lead.t); } return; }
    if (D.kind === 'line') { if (D.moved) done('Bend motion path'); else setTime(snapT(D.at.t)); return; }
    done('Edit motion path');
  },
  dbl(_e, p) {
    const L = this.layer(); if (!L) return;
    const h0 = this.hit(L, p); if (h0) { if (h0.part !== 'key') { delete h0.it.k[h0.part]; done('Remove handle'); } return; }
    const at = this.lineAt(L, p); if (at) this.insert(L, snapT(at.t));
  },
  /** A keyframe on the line at a time; the path keeps its shape (the curve is split there). */
  insert(L, t: number) {
    const ks = keysOf(L); if (keyAt(L, 'position', t, EPS())) return;
    const i = ks.findIndex((k, j) => j < ks.length - 1 && t > k.t && t < ks[j + 1].t), a = ks[i], b = ks[i + 1], bent = i >= 0 && (a.to || b.ti), v = evalProp(L, 'position', t);
    toggleKeyAt(L, 'position', t);
    const k = keyAt(L, 'position', t, EPS()); if (!k) return;
    if (bent) {
      const at = this.split(a, b, v); a.to = at.ao; k.ti = at.ki; k.to = at.ko; b.ti = at.bi;
    }
    if (i >= 0 && a.e !== 'hold') { k.flow = true; }
    pick(L, [k]); done('Add keyframe');
  },
  /** Split the curve from a to b at the point nearest v: the new handles. */
  split(a, b, v) {
    const p0 = a.v, p3 = b.v, p1 = [p0[0] + (a.to?.[0] || 0), p0[1] + (a.to?.[1] || 0)], p2 = [p3[0] + (b.ti?.[0] || 0), p3[1] + (b.ti?.[1] || 0)], mix = (x, y, s) => [x[0] + (y[0] - x[0]) * s, x[1] + (y[1] - x[1]) * s];
    let u = 0.5, best = Infinity;
    const cut = (s) => { const ab = mix(p0, p1, s), bc = mix(p1, p2, s), cd = mix(p2, p3, s), abc = mix(ab, bc, s), bcd = mix(bc, cd, s); return { ab, cd, abc, bcd, q: mix(abc, bcd, s) }; };
    for (let j = 1; j < 400; j++) { const q = cut(j / 400).q, d = Math.hypot(q[0] - v[0], q[1] - v[1]); if (d < best) { best = d; u = j / 400; } }
    const c = cut(u), d = (x, o) => [r2(x[0] - o[0]), r2(x[1] - o[1])];
    return { ao: d(c.ab, p0), ki: d(c.abc, c.q), ko: d(c.bcd, c.q), bi: d(c.cd, p3) };
  },
  remove(L) { const p = L.props.position, gone = chosen(L); if (!gone.length) return; p.k = p.k.filter((k) => !gone.includes(k)); if (!p.k.length) { p.v = deep(gone[0].v); delete p.k; } S.selKeys.clear(); done('Delete keyframes'); },
  selectAll() { const L = this.layer(); if (L) pick(L, keysOf(L)); },
  /** Arrow keys, with keyframes selected. */
  nudge(dx: number, dy: number) { const L = this.layer(), ks = L ? chosen(L) : []; if (!ks.length) return false; for (const k of ks) { const l = inParent(L, k, [dx, dy]); k.v = [r2(k.v[0] + l[0]), r2(k.v[1] + l[1])]; } done('Nudge keyframes'); return true; },
  /** The same speed all the way: the keyframes between the ends go where the distance says, and none of them stops. */
  even(L) {
    const ks = keysOf(L), sel = chosen(L), a = sel.length > 2 ? ks.indexOf(sel[0]) : 0, b = sel.length > 2 ? ks.indexOf(sel[sel.length - 1]) : ks.length - 1; if (b - a < 2) return toast('Even speed needs three or more keyframes');
    const len: number[] = [0]; for (let i = a; i < b; i++) len.push(len[len.length - 1] + spatialLength(ks[i], ks[i + 1])); const all = len[len.length - 1]; if (all < 1e-6) return;
    const t0 = ks[a].t, t1 = ks[b].t, step = tf(1);
    for (let i = a + 1; i < b; i++) { ks[i].t = clamp(snapT(t0 + (len[i - a] / all) * (t1 - t0)), ks[i - 1].t + step, t1 - step * (b - i)); ks[i].flow = true; if (!Array.isArray(ks[i].e)) ks[i].e = [0.33, 0, 0.67, 1]; }
    sortKeys(L.props.position); done('Even speed');
  },
  reverse(L) {
    const ks = keysOf(L), vs = ks.map((k) => ({ v: k.v, to: k.ti, ti: k.to })).reverse();
    ks.forEach((k, i) => { k.v = vs[i].v; delete k.to; delete k.ti; if (vs[i].to) k.to = vs[i].to; if (vs[i].ti) k.ti = vs[i].ti; });
    L.props.position.v = deep(ks[0].v); done('Reverse motion path');
  },
  /** The motion path as a path layer of its own. */
  toLayer(L) {
    const sub = { c: false, p: keysOf(L).map((k) => V(k.v[0], k.v[1], k.ti?.[0] || 0, k.ti?.[1] || 0, k.to?.[0] || 0, k.to?.[1] || 0)) };
    if (sub.p.length < 2) return;
    const N = newLayer('path', { name: `${L.name} path`, parent: L.parent || null }), c = centerPath([sub]);
    setStatic(N, 'path', [sub]); setStatic(N, 'position', c.map(r2)); setStatic(N, 'fill', deep(NONE)); setStatic(N, 'stroke', solid('#ffffff')); setStatic(N, 'strokeWidth', 3);
    addLayer(N); commit('Path from motion'); UI.refreshAll(); View.request();
  },
  overlay(x, acc) {
    const L = this.layer(); if (!L) return;
    x.save();
    for (const it of this.shown(L)) for (const part of ['to', 'ti']) if (it[part]) {
      x.strokeStyle = 'rgba(0,0,0,.55)'; x.lineWidth = 3; x.beginPath(); x.moveTo(it.s[0], it.s[1]); x.lineTo(it[part][0], it[part][1]); x.stroke();
      x.strokeStyle = acc; x.lineWidth = 1.5; x.stroke();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(it[part][0], it[part][1], 4, 0, 7); x.fill(); x.stroke();
    }
    // Squares turn, circles curve smoothly; the selected ones are in the selected color, the playhead's has a ring.
    for (const it of this.items(L)) {
      drawKey(x, it.s[0], it.s[1], picked(L, it.k) ? 6 : 5, curved(it.k) && !isCusp(it.k) ? 'ease' : 'square', picked(L, it.k));
      if (Math.abs(it.k.t - S.t) < EPS()) { x.strokeStyle = acc; x.lineWidth = 2; x.beginPath(); x.arc(it.s[0], it.s[1], 10, 0, 7); x.stroke(); }
    }
    const D = View.drag;
    if (D?.tool === 'motion' && D.kind === 'box' && D.r) { x.fillStyle = accentA(0.12); x.strokeStyle = acc; x.lineWidth = 1; x.setLineDash([3, 3]); x.fillRect(D.r.x, D.r.y, D.r.w, D.r.h); x.strokeRect(D.r.x + 0.5, D.r.y + 0.5, D.r.w, D.r.h); }
    x.restore();
  },
  showBar() { ControlBar.rebuild(); },
  hideBar() { ControlBar.rebuild(); },
  barSig() {
    const L = selLayer(); if (!L) return '';
    const ks = this.layer() ? keysOf(L) : [];
    return `${ks.map((k, i) => `${k.id}${picked(L, k) ? '*' : ''}${curved(k) ? 'c' : ''}${flowsAt(ks, i) ? 'f' : ''}`).join()}:${!!keyAt(L, 'position', snapT(S.t), EPS())}:${!!L.autoOrient}:${JSON.stringify(Prefs.motionPath ?? {})}`;
  },
  bar(): BarGroups {
    const L = selLayer(), M = this.layer();
    const look: BarGroups = [[
      bar.word('Line'), bar.num({ title: 'How thick the motion path is drawn', min: 1, max: 12, step: 0.5, reset: 3, suffix: ' px', width: 78, get: () => pathLook().line, set: (v) => { Prefs.motionPath = { ...(Prefs.motionPath ?? {}), line: v }; savePrefs(); View.request(); } }),
      dd([['0', 'Whole path'], ['10', '10 frames around'], ['30', '30 frames around'], ['60', '60 frames around'], ['120', '120 frames around']], String(pathLook().around), (v) => setLook({ around: +v }), { title: 'How much of the path shows: all of it, or the frames around the playhead', style: 'width:138px' }) as unknown as Node,
      bar.btn('Dots', 'A dot on every frame: close together is slow, far apart is fast', () => setLook({ dots: !pathLook().dots }), { on: pathLook().dots }),
      bar.btn('Always show', 'Also draw the path while other tools are in use', () => setLook({ always: !pathLook().always }), { on: pathLook().always }),
    ]];
    if (!L) return [[bar.word('Select a layer to see the way it travels')], ...look];
    const now = !!keyAt(L, 'position', snapT(S.t), EPS());
    const key = bar.act(now ? 'diamond' : 'diamondO', now ? 'Remove the Position keyframe at the playhead' : 'Add a Position keyframe at the playhead', () => { if (M && !now) { this.insert(L, snapT(S.t)); return; } toggleKey(L, 'position'); done('Keyframe'); }, { on: now });
    if (!M) return [[key, bar.word(`“${L.name}” has no Position keyframes yet`)], ...look];
    const ks = keysOf(L), sel = chosen(L), n = sel.length, on = n ? sel : ks, all = (kind: Kind, label: string) => () => { setKind(L, on, kind); done(label); }, who = n ? 'the selected keyframes' : 'every keyframe';
    const move = (c: 0 | 1, v: number, f: boolean) => { const d = v - centre(L, sel)[c]; for (const k of sel) { const l = inParent(L, k, c ? [0, d] : [d, 0]); k.v = [r2(k.v[0] + l[0]), r2(k.v[1] + l[1])]; } L.props.position.v = deep(ks[0].v); UI.live(); if (f) commit('Move keyframes'); };
    const flowing = on.some((k) => k.flow);
    return [
      [bar.act('selectAll', 'Select every keyframe of the path (Ctrl+A)', () => this.selectAll(), { disabled: n === ks.length }), key, bar.act('nodeDelete', 'Delete the selected keyframes (Del)', () => this.remove(L), { disabled: !n })],
      [bar.act('nodeCusp', `Corner: straight lines in and out of ${who}`, all('corner', 'Corner nodes')), bar.act('nodeSmooth', `Smooth: curve through ${who} (Ctrl+double-click one of them)`, all('smooth', 'Smooth nodes')),
        bar.act('nodeSymmetric', `Symmetric: both handles of ${who} equally long`, all('symmetric', 'Symmetric nodes')), bar.act('nodeAuto', `Auto-smooth: give ${who} fresh handles from the keyframes beside them`, all('auto', 'Auto-smooth nodes'))],
      [bar.btn('Flow', `Move through ${who} without stopping`, () => { const was = new Set(S.selKeys); if (!chosen(L).length) for (const k of ks) S.selKeys.add(keyRef(L, 'position', k)); const c = flowSelected(!flowing); S.selKeys = was; if (c) { done(flowing ? 'Stop at keyframes' : 'Flow through keyframes'); Timeline.draw(); } else toast('Flowing through needs a keyframe before and after'); }, { on: flowing }),
        bar.btn('Even speed', 'Travel at one speed all the way: the keyframes between the first and last move in time to fit', () => this.even(L), { disabled: ks.length < 3 }),
        bar.act('reverse', 'Travel the path the other way', () => this.reverse(L)),
        bar.btn('Turn along path', 'The layer turns to face the way it goes (its Rotation is added on top)', () => { if (L.autoOrient) delete L.autoOrient; else L.autoOrient = true; done('Turn along path'); }, { on: !!L.autoOrient })],
      n ? [bar.num({ label: 'X', title: 'X of the selected keyframes (their middle)', width: 78, get: () => centre(L, chosen(L).length ? chosen(L) : ks)[0], set: (v, f) => move(0, v, f) }), bar.num({ label: 'Y', title: 'Y of the selected keyframes (their middle)', width: 78, get: () => centre(L, chosen(L).length ? chosen(L) : ks)[1], set: (v, f) => move(1, v, f) })] : [],
      ...look,
      [bar.btn('To path layer', 'Make a path layer with the shape of this motion path', () => this.toLayer(L)), bar.act('trash', 'Stop moving: remove every Position keyframe', () => { clearAnim(L, 'position'); done('Remove motion path'); })],
    ];
  },
};
