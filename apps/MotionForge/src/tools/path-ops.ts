import { commit } from '../core/history';
import { evalProp } from '../core/model/motion';
import { S } from '../state/app-state';
import { mapPathValues } from './node-bar';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';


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
    let A = v[sa], Bs = v[sb]; const rev = s => ({ c: false, p: s.p.slice().reverse().map(w => { const o = [w[0], w[1], w[4], w[5], w[2], w[3]]; if (w[6]) o[6] = w[6]; return o; }) });
    if (va === 0) A = rev(A); if (vb !== 0) Bs = rev(Bs);
    const l = A.p[A.p.length - 1], f = Bs.p[0]; let bp = Bs.p;
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.5) { l[4] = f[4]; l[5] = f[5]; bp = bp.slice(1); }
    const merged = { c: false, p: [...A.p, ...bp] };
    const lo = Math.min(sa, sb), hi = Math.max(sa, sb); v.splice(hi, 1); v.splice(lo, 1, merged); return v;
  });
  S.selVerts.clear(); commit('Join nodes'); UI.live();
}
