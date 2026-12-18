import { commit } from '../core/history';
import { evalProp } from '@forge/motion/core/model/motion';
import { S } from '../state/app-state';
import { mapPathValues } from './node-bar';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';


/* The structure edits below change the path in every keyframe, so node counts stay matched. */
const copy = (w) => w.slice();
const reversed = (s) => ({ c: false, p: s.p.slice().reverse().map(w => { const o = [w[0], w[1], w[4], w[5], w[2], w[3]]; if (w[6]) o[6] = w[6]; if (w[7]) o[7] = w[7]; return o; }) });
/** Open ends carry no handle that points past them. */
function trimEnds(s) { if (s.p.length) { s.p[0][2] = s.p[0][3] = 0; const l = s.p[s.p.length - 1]; l[4] = l[5] = 0; } return s; }
const selected = () => {
  const by = new Map<number, Set<number>>();
  for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); (by.get(si) || by.set(si, new Set()).get(si)).add(vi); }
  return [...by].sort((a, b) => b[0] - a[0]);
};
const done = (label) => { S.selVerts.clear(); commit(label); UI.live(); };

/** Break the path at every selected node (Shift+B). */
export function breakNodes(L) {
  const by = selected(); if (!by.length) return toast('Select the nodes to break the path at');
  mapPathValues(L, v => {
    for (const [si, set] of by) {
      let s = v[si]; if (!s) continue;
      const n = s.p.length; let cuts = [...set].filter(i => i < n).sort((a, b) => a - b);
      if (s.c) {
        // A closed path opens at the first cut; the rest cut that open path.
        const c = cuts[0];
        s = { c: false, p: [...s.p.slice(c), ...s.p.slice(0, c), s.p[c]].map(copy) };
        cuts = cuts.slice(1).map(i => i - c);
      }
      const pieces: any[] = []; let from = 0;
      for (const c of cuts) { if (c <= from || c >= s.p.length - 1) continue; pieces.push({ c: false, p: s.p.slice(from, c + 1).map(copy) }); from = c; }
      pieces.push({ c: false, p: s.p.slice(from).map(copy) });
      v.splice(si, 1, ...pieces.map(trimEnds));
    }
    return v;
  });
  done('Break path');
}

/** Remove each segment whose two nodes are both selected (Alt+B). */
export function deleteSegments(L) {
  const cur = evalProp(L, 'path', S.t), by = selected();
  const cutsOf = (s, set) => { const n = s.p.length, out: number[] = []; for (let i = 0; i < (s.c ? n : n - 1); i++) if (set.has(i) && set.has((i + 1) % n)) out.push(i); return out; };
  if (!by.some(([si, set]) => cur[si] && cutsOf(cur[si], set).length)) return toast('Select two neighboring nodes');
  mapPathValues(L, v => {
    for (const [si, set] of by) {
      let s = v[si]; if (!s) continue;
      let cuts = cutsOf(s, set); if (!cuts.length) continue;
      const n = s.p.length;
      if (s.c) {
        const c = cuts[0];
        s = { c: false, p: [...s.p.slice(c + 1), ...s.p.slice(0, c + 1)].map(copy) };
        cuts = cuts.slice(1).map(i => (i - c - 1 + n) % n).sort((a, b) => a - b);
      }
      const pieces: any[] = []; let from = 0;
      for (const c of cuts) { pieces.push({ c: false, p: s.p.slice(from, c + 1).map(copy) }); from = c + 1; }
      pieces.push({ c: false, p: s.p.slice(from).map(copy) });
      v.splice(si, 1, ...pieces.filter(p => p.p.length >= 2).map(trimEnds));
    }
    return v;
  });
  done('Delete segment');
}

/** Join (Shift+J): two end nodes become one; otherwise each run of neighboring selected nodes merges in the middle. */
export function joinSelected(L) {
  const keys = [...S.selVerts].map(k => k.split(':').map(Number));
  const cur = evalProp(L, 'path', S.t), isEnd = ([si, vi]) => cur[si] && !cur[si].c && (vi === 0 || vi === cur[si].p.length - 1);
  if (keys.length === 2 && keys.every(isEnd)) return joinNodes(L);
  const by = selected();
  const runs = (s, set) => {
    const n = s.p.length, out: number[][] = [];
    const start = s.c ? Math.max(0, [...Array(n).keys()].find(i => !set.has(i)) ?? 0) : 0;
    let run: number[] = [];
    for (let k = 0; k < n; k++) { const i = (start + k) % n; if (set.has(i)) run.push(i); else if (run.length) { out.push(run); run = []; } }
    if (run.length) out.push(run);
    return out.filter(r => r.length > 1 && r.length < n);
  };
  if (!by.some(([si, set]) => cur[si] && runs(cur[si], set).length)) return toast('Select two end nodes, or neighboring nodes, to join');
  mapPathValues(L, v => {
    for (const [si, set] of by) {
      const s = v[si]; if (!s) continue;
      const drop = new Set<number>();
      for (const r of runs(s, set)) {
        const a = s.p[r[0]], b = s.p[r[r.length - 1]];
        const x = r.reduce((t, i) => t + s.p[i][0], 0) / r.length, y = r.reduce((t, i) => t + s.p[i][1], 0) / r.length;
        const m = a.slice(); m[0] = x; m[1] = y; m[2] = a[2]; m[3] = a[3]; m[4] = b[4]; m[5] = b[5];
        s.p[r[0]] = m; r.slice(1).forEach(i => drop.add(i));
      }
      s.p = s.p.filter((_, i) => !drop.has(i));
    }
    return v;
  });
  done('Merge nodes');
}

/** Join two end nodes with a straight segment (Alt+J); on one path's two ends it closes the path. */
export function joinWithSegment(L) {
  const keys = [...S.selVerts].map(k => k.split(':').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cur = evalProp(L, 'path', S.t), isEnd = ([si, vi]) => cur[si] && !cur[si].c && (vi === 0 || vi === cur[si].p.length - 1);
  if (keys.length !== 2 || !keys.every(isEnd)) return toast('Select two end nodes to join with a segment');
  const [[sa, va], [sb, vb]] = keys;
  mapPathValues(L, v => {
    if (sa === sb) { const s = v[sa]; s.c = true; s.p[0][2] = s.p[0][3] = 0; const l = s.p[s.p.length - 1]; l[4] = l[5] = 0; return v; }
    let A = v[sa], B = v[sb];
    if (va === 0) A = reversed(A); if (vb !== 0) B = reversed(B);
    const l = A.p[A.p.length - 1]; l[4] = l[5] = 0; B.p[0][2] = B.p[0][3] = 0;
    v.splice(Math.max(sa, sb), 1); v.splice(Math.min(sa, sb), 1, { c: false, p: [...A.p, ...B.p] });
    return v;
  });
  done('Join with segment');
}

export function cutAtNode(L, si, vi) {
  mapPathValues(L, v => {
    const s = v[si]; if (!s) return v; const n = s.p.length;
    if (s.c) { const a = s.p.slice(vi), b = s.p.slice(0, vi); const p = [...a, ...b, s.p[vi].slice()]; p[0] = p[0].slice(); p[0][2] = p[0][3] = 0; const l = p[p.length - 1]; l[4] = l[5] = 0; v[si] = { c: false, p }; }
    else if (vi > 0 && vi < n - 1) { const A = s.p.slice(0, vi + 1).map(w => w.slice()), Bp = s.p.slice(vi).map(w => w.slice()); A[A.length - 1][4] = A[A.length - 1][5] = 0; Bp[0][2] = Bp[0][3] = 0; v.splice(si, 1, { c: false, p: A }, { c: false, p: Bp }); }
    return v;
  });
  S.selVerts.clear();
}
/* join two selected end nodes (node tool) */
export function joinNodes(L) {
  const keys = [...S.selVerts].map(k => k.split(':').map(Number)); if (keys.length !== 2) return toast('Select exactly two end nodes');
  const cur = evalProp(L, 'path', S.t); const isEnd = ([si, vi]) => cur[si] && !cur[si].c && (vi === 0 || vi === cur[si].p.length - 1);
  if (!keys.every(isEnd)) return toast('Both nodes must be ends of open paths');
  const [[sa, va], [sb, vb]] = keys;
  mapPathValues(L, v => {
    if (sa === sb) { const s = v[sa]; s.c = true; const f = s.p[0], l = s.p[s.p.length - 1]; if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.5) { f[2] = l[2]; f[3] = l[3]; s.p.pop(); } return v; }
    let A = v[sa], Bs = v[sb];
    if (va === 0) A = reversed(A); if (vb !== 0) Bs = reversed(Bs);
    const l = A.p[A.p.length - 1], f = Bs.p[0]; let bp = Bs.p;
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.5) { l[4] = f[4]; l[5] = f[5]; bp = bp.slice(1); }
    const merged = { c: false, p: [...A.p, ...bp] };
    const lo = Math.min(sa, sb), hi = Math.max(sa, sb); v.splice(hi, 1); v.splice(lo, 1, merged); return v;
  });
  S.selVerts.clear(); commit('Join nodes'); UI.live();
}
