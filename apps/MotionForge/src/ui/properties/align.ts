import { setValue } from '../../anim/keyframes';
import { commit } from '../../core/history';
import { evalLayer } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { h } from '@forge/motion/core/util';
import { layerBounds, layerWorld } from '@forge/motion/render/geometry';
import { S, topSelLayers } from '../../state/app-state';
import { Prefs, savePrefs } from '../../state/prefs';
import { dd } from '../components/dropdown-field';
import { Tip } from '../components/tips';
import { toast } from '../components/toast';
import { icon } from '../icons';
import { Props } from './panel';
import { UI } from '../ui';
import { View } from '../../view/viewport';


/* ---- Align & distribute ---- */
export const ALIGN_TO = [['selection', 'Selection area'], ['canvas', 'Canvas'], ['drawing', 'All layers'], ['first', 'First selected'], ['last', 'Last selected'], ['biggest', 'Biggest layer'], ['smallest', 'Smallest layer']];
export function alignLayers(how, rel) {
  const Ls = topSelLayers().filter(l => !l.locked); if (!Ls.length) return;
  const box = l => { const ev = evalLayer(l, S.t), m = layerWorld(l, S.t, ev), b = layerBounds(l, ev); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) { const q = m.transformPoint(new DOMPoint(px, py)); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } return { x0, y0, x1, y1 }; };
  const bs = Ls.map(box);
  const union = list => ({ x0: Math.min(...list.map(b => b.x0)), y0: Math.min(...list.map(b => b.y0)), x1: Math.max(...list.map(b => b.x1)), y1: Math.max(...list.map(b => b.y1)) });
  // "Align to", as in VectorForge. The reference layer (first, last, biggest, smallest selected) stays where it is.
  const area = b => (b.x1 - b.x0) * (b.y1 - b.y0), ids = [...S.selSet];
  const pick = () => {
    if (rel === 'first' || rel === 'last') return Ls.find(l => l.id === (rel === 'first' ? ids.find(i => Ls.some(l2 => l2.id === i)) : [...ids].reverse().find(i => Ls.some(l2 => l2.id === i))));
    if (rel === 'biggest' || rel === 'smallest') return Ls[bs.reduce((best, b, i) => (rel === 'biggest' ? area(b) > area(bs[best]) : area(b) < area(bs[best])) ? i : best, 0)];
    return null;
  };
  const key = Ls.length > 1 ? pick() : null;
  const canvas = { x0: 0, y0: 0, x1: P.w, y1: P.h };
  const everything = () => union(P.layers.filter(l => l.visible && l.type !== 'null').map(box));
  const R = rel === 'drawing' ? everything() : rel === 'canvas' || Ls.length === 1 ? canvas : key ? box(key) : union(bs);
  const move = (l, dx, dy) => { if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return; const d = View.toParentDelta(l, [dx, dy]), p = evalProp(l, 'position', S.t); setValue(l, 'position', [Math.round((p[0] + d[0]) * 100) / 100, Math.round((p[1] + d[1]) * 100) / 100]); };
  if (how === 'distH' || how === 'distV') {
    if (Ls.length < 3) { toast('Select 3 or more layers to distribute'); return; }
    const H = how === 'distH', idx = Ls.map((l, i) => i).sort((a, b) => H ? bs[a].x0 - bs[b].x0 : bs[a].y0 - bs[b].y0);
    const total = idx.reduce((s, i) => s + (H ? bs[i].x1 - bs[i].x0 : bs[i].y1 - bs[i].y0), 0), first = bs[idx[0]], last = bs[idx[idx.length - 1]];
    const gap = ((H ? last.x1 - first.x0 : last.y1 - first.y0) - total) / (idx.length - 1); let pos = H ? first.x0 : first.y0;
    for (const i of idx) { const b = bs[i]; if (H) move(Ls[i], pos - b.x0, 0); else move(Ls[i], 0, pos - b.y0); pos += (H ? b.x1 - b.x0 : b.y1 - b.y0) + gap; }
  } else Ls.forEach((l, i) => {
    const b = bs[i]; if (key === l) return;
    const dx = how === 'alL' ? R.x0 - b.x0 : how === 'alR' ? R.x1 - b.x1 : how === 'alCH' ? (R.x0 + R.x1) / 2 - (b.x0 + b.x1) / 2 : 0;
    const dy = how === 'alT' ? R.y0 - b.y0 : how === 'alB' ? R.y1 - b.y1 : how === 'alCV' ? (R.y0 + R.y1) / 2 - (b.y0 + b.y1) / 2 : 0;
    move(l, dx, dy);
  });
  commit('Align'); UI.refreshAll(); View.request();
}

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupAlignBar() {
  Props.alignBar = function (Ls) {
    const rel = Prefs.alignRel || 'selection';
    const b = (id, tip) => { const e = h('div', { class: 'ibtn albtn', html: icon(id, 16) }); e.onclick = () => alignLayers(id, Prefs.alignRel || 'selection'); Tip.attach(e, tip); return e; };
    const relDD = dd(ALIGN_TO, rel, v => { Prefs.alignRel = v; savePrefs(); }, { style: 'width:112px;min-width:0;flex:0 1 112px;height:22px;font-size:11px', title: 'Align to… (one layer always aligns to the canvas)' });
    return h('div', { class: 'alignbar' },
      b('alL', { t: 'Align left edges', d: 'Lines up the left edges.' }), b('alCH', { t: 'Align horizontal centers', d: 'Centers on a vertical line.' }), b('alR', { t: 'Align right edges' }), h('span', { class: 'ob-sep', style: 'height:14px' }),
      b('alT', { t: 'Align top edges' }), b('alCV', { t: 'Align vertical centers', d: 'Centers on a horizontal line.' }), b('alB', { t: 'Align bottom edges' }), h('span', { class: 'ob-sep', style: 'height:14px' }),
      b('distH', { t: 'Distribute horizontally', d: 'Equal gaps between 3+ layers, left to right.' }), b('distV', { t: 'Distribute vertically', d: 'Equal gaps between 3+ layers, top to bottom.' }), h('span', { style: 'flex:1' }), relDD);
  };
}
